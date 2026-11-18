#!/bin/sh
# DEL7: docs/cutover.md is the operator's cutover runbook. It must list each OwlServer cutover
# commit (so the doc cannot drift from what was delivered) and name the OIDC claims the WordPress
# provider must issue (the contract the new API reads). This is an offline doc lint only: the
# WordPress deploy itself is the operator's, validated at cutover (no live WordPress here).
#
# The OwlServer commits live in a separate repo, so this check does not touch OwlServer; it checks
# that docs/cutover.md names each commit subject and each required claim. Keep the subjects below in
# step with the OwlServer `patch-library` commit messages.
set -eu
cd "$(dirname "$0")/../.."

doc="docs/cutover.md"
[ -s "$doc" ] || { echo "$doc is missing or empty"; exit 1; }

status=0

# Each OwlServer cutover commit subject must appear in the runbook (so deploying by the doc covers
# every commit). Matched as fixed strings.
subjects="
Add OIDC claims plugin for patch-library cutover
Add 301 from /patch-library/* to the standalone site (cutover)
Point the My Patches link at the standalone site (cutover)
Retire the WordPress patch-library integration at cutover
Let every WordPress role sign in through OIDC (owl-oidc-claims)
"
# Read the list line by line without a subshell (so status survives).
oldIFS=$IFS
IFS='
'
for subject in $subjects; do
  [ -n "$subject" ] || continue
  if ! grep -qF -- "$subject" "$doc"; then
    echo "$doc does not list the OwlServer cutover commit: $subject"
    status=1
  fi
done
IFS=$oldIFS

# The OIDC claim names the API reads (docs/api.md, "Authentication") must be named in the runbook.
for claim in wp_user_id wp_admin name sub; do
  if ! grep -qF -- "$claim" "$doc"; then
    echo "$doc does not mention the OIDC claim: $claim"
    status=1
  fi
done

# The new site host and the cutover gate constant must be documented.
for token in 'patches.rebeltech.org' 'OWL_PATCH_LIBRARY_CUTOVER' 'OpenID Connect Server'; do
  if ! grep -qF -- "$token" "$doc"; then
    echo "$doc does not mention: $token"
    status=1
  fi
done

# The runbook must cover DNS/TLS, the data copy (ESC4/DEL6) and rollback.
for heading in 'DNS and TLS' 'Data copy' 'Rollback'; do
  if ! grep -qiF -- "$heading" "$doc"; then
    echo "$doc is missing the section: $heading"
    status=1
  fi
done

if [ "$status" -eq 0 ]; then
  echo "cutover-docs ok (docs/cutover.md lists each OwlServer cutover commit, the OIDC claims, DNS/TLS, data copy and rollback)"
fi
exit "$status"
