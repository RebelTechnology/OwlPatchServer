#!/bin/sh
# Copies one commit of this repository to a host as a new release directory, next to the ones already there and
# without touching them. The host needs no git and no access to the repository. See docs/deploy.md.
#
#   deploy/ship.sh [--commit REV] [--dry-run] HOST REMOTE_ROOT
#
#   --commit REV   what to ship [main]
#   --dry-run      print what would be copied, copy nothing
#   HOST           an ssh destination (user@host, or a Host from ~/.ssh/config)
#   REMOTE_ROOT    the deployment root on the host, e.g. /opt/opl: the release lands in REMOTE_ROOT/releases/<commit>
#
# It sends `git archive` of the commit, so only tracked files go: never deploy/.env, the data, build output or local
# changes. The release directory gets a file RELEASE holding the full commit id. It is unpacked under a temporary
# name and renamed when complete, and an existing release directory is never overwritten. SSH names another ssh
# command (tests use a stub). Prints the commands to run on the host next.
set -eu
usage() { echo "usage: deploy/ship.sh [--commit REV] [--dry-run] HOST REMOTE_ROOT" >&2; exit 2; }

rev=main
dry=0
while [ $# -gt 0 ]; do
  case "$1" in
    --commit) [ $# -ge 2 ] || usage; rev=$2; shift 2 ;;
    --dry-run) dry=1; shift ;;
    -*) usage ;;
    *) break ;;
  esac
done
[ $# -eq 2 ] || usage
host=$1
root=$2
ssh_cmd=${SSH:-ssh}

# Both reach a remote shell: allow plain names only.
case "$host" in ''|-*|*[!A-Za-z0-9@._:-]*) echo "ship.sh: unsupported host name: $host" >&2; exit 2 ;; esac
case "$root" in /*) ;; *) echo "ship.sh: REMOTE_ROOT must be an absolute path" >&2; exit 2 ;; esac
case "$root" in *[!A-Za-z0-9/._-]*|*/../*|*/..) echo "ship.sh: unsupported REMOTE_ROOT: $root" >&2; exit 2 ;; esac

cd "$(dirname "$0")/.."
commit=$(git rev-parse --verify --quiet "$rev^{commit}") || { echo "ship.sh: no commit $rev" >&2; exit 2; }
git merge-base --is-ancestor "$commit" main 2>/dev/null ||
  echo "ship.sh: warning: $commit is not on main" >&2
dest=$root/releases/$commit
files=$(git ls-tree -r --name-only "$commit" | wc -l | tr -d ' ')
echo "ship.sh: $(git log -1 --format='%h %cs %s' "$commit")"
echo "ship.sh: $files files to $host:$dest"
[ "$dry" = 1 ] && { echo "ship.sh: dry run, nothing copied"; exit 0; }

git archive --format=tar "$commit" | "$ssh_cmd" "$host" "set -eu
d='$dest'
if [ -e \"\$d\" ]; then echo \"ship.sh: \$d already exists; not overwritten\" >&2; exit 3; fi
mkdir -p '$root/releases'
rm -rf \"\$d.part\"; mkdir \"\$d.part\"
tar -x -f - -C \"\$d.part\"
printf '%s\n' '$commit' > \"\$d.part/RELEASE\"
mv \"\$d.part\" \"\$d\"
echo \"ship.sh: unpacked \$d\""

cat <<EOF
ship.sh: next, on $host:
  cd $dest
  deploy/upgrade.sh --env-file <the running stack's env file>            # checks only, changes nothing
  deploy/upgrade.sh --env-file <the running stack's env file> --apply    # backs up and replaces the containers
EOF
