# Cutover (DEL7)

How to move the OWL patch library from WordPress (`www.rebeltech.org/patch-library/...`) to the
standalone site at `patch.rebeltech.org`. This is the operator's runbook: the ordered steps, the
WordPress-side commits to deploy, DNS and TLS, the data copy, and rollback.

Nothing here changes the live site on its own. The WordPress-side commits (in the `OwlServer`
repo, branch `patch-library`) are written to be deployed **at** cutover; every behaviour change is
gated behind a WordPress constant that is unset until you set it. Deploy them, set the constant, and
point DNS when the new site is ready.

## What moves

- The SPA, served today by WordPress from the `shopkeeper-child` theme under `/patch-library/...`,
  is replaced by the standalone site, which serves the same views from its own root
  (`/patches/latest`, `/patch/<seoName>`, `/create-patch`, `/edit-patch/<seoName>`, `/device`,
  `/login`; see `spa/src/routes.js`).
- Authentication moves from the WordPress cookie + XML-RPC bridge (`owl-api-bridge.php`) to
  WordPress acting as an **OpenID Connect provider**. The new API reads the user's identity from
  OIDC claims (`docs/api.md`, "Authentication"); it no longer reads WordPress cookies.
- Source uploads move from `owl-patch-uploader.php` into the new API.

WordPress keeps everything else (the shop, the wiki, the rest of `www.rebeltech.org`). Only the
patch library leaves it.

## The OIDC claims contract

The claim **names** the new API consumes are the contract; the WordPress provider must issue exactly
those. They are documented once in `docs/api.md` ("Authentication") and must not drift from it. For
the WordPress provider (API settings `OIDC_WORDPRESS_CLAIM_*`):

| Claim | Meaning | Required | API setting (default) |
|---|---|---|---|
| `sub` | subject: the WordPress `user_login` (the plugin's choice; not the numeric id, which is `wp_user_id`) | yes | — |
| `wp_user_id` | WordPress user id, positive integer (JSON number); becomes `users.wpUserId` (what `author.wordpressId` and `starList.userId` hold) | yes | `OIDC_WORDPRESS_CLAIM_WP_USER_ID` (`wp_user_id`) |
| `name` | display name | yes | `OIDC_WORDPRESS_CLAIM_DISPLAY_NAME` (`name`) |
| `wp_admin` | whether the user is a WordPress administrator (JSON boolean, from the `manage_options` capability); the API also treats a `roles` claim containing `administrator` as admin | no | `OIDC_WORDPRESS_CLAIM_ADMIN` (`wp_admin`) |

### Claims WordPress actually issues

Recorded by `ci/full.d/61-wordpress-oidc.sh` (`test/wordpress/`) against a local WordPress 6 (PHP 8.2) with
OpenID Connect Server 2.0.3 and `owl-oidc-claims.php`. The plugin returns the profile claims from the
**userinfo** endpoint; the **ID token** carries only the standard claims. The API handles this: when the ID token
has no `wp_user_id` it calls userinfo and merges the result (`api/routes/auth.js`). Example values for an
administrator (`wpadmin`, user id 1, display name `Åsa Admin`) and an ordinary user (`zoe`, id 2, `Zoë Müller`):

| Claim | In | Example (administrator / ordinary user) |
|---|---|---|
| `iss` | ID token | `http://127.0.0.1:<port>/` (the site's `home_url('/')`, with the trailing slash) |
| `aud` | ID token | `owl-patch-library` |
| `sub` | ID token, userinfo | `wpadmin` / `zoe` (the `user_login`) |
| `iat`, `exp`, `auth_time`, `nonce` | ID token | times; the `nonce` the API sent |
| `name` | userinfo | `Åsa Admin` / `Zoë Müller` (the display name, UTF-8 intact) |
| `wp_user_id` | userinfo | `1` / `2` (number) |
| `wp_admin` | userinfo | `true` / `false` (boolean) |
| `username` | userinfo | `wpadmin` / `zoe` |
| `nickname` | userinfo | `wpadmin` / `zoe` (`user_nicename`) |
| `picture` | userinfo | the user's Gravatar URL |
| `scope` | userinfo | `openid profile email` |

Discovery (`/.well-known/openid-configuration`) lists `issuer` `<site>/`, `authorization_endpoint`
`<site>/wp-json/openid-connect/authorize`, `token_endpoint` `<site>/wp-json/openid-connect/token`,
`userinfo_endpoint` `<site>/wp-json/openid-connect/userinfo`, `jwks_uri` `<site>/.well-known/jwks.json`, RS256.
Pretty permalinks must be on for the discovery URL and `/wp-json/...` to resolve (they are on rebeltech.org).

What the run found, and what to expect at cutover:

- **Who may sign in.** OpenID Connect Server only lets users with the `edit_posts` capability through
  (filter `oidc_minimal_capability`); a subscriber or shop customer was refused with "You don't have permission to
  use OpenID Connect". `owl-oidc-claims.php` now sets the capability to `read` (OwlServer commit 5 below), so every
  account can sign in. That filter applies to every OIDC client of the site.
- **Consent screen.** The plugin asks each user, once per client, "Do you want to log in to ... with your ...
  account?" with an Authorize button before the first sign-in. Registering the client with
  `'requires_consent' => false` in `owl_oidc_registered_clients()` skips it; left as the plugin's default.
- **HTTPS.** The plugin does not require HTTPS for the issuer, so the local run is plain `http` on `127.0.0.1`
  (the API accepts that; its session cookie is `Secure`, which browsers allow on `127.0.0.1`). On
  rebeltech.org the issuer is `https://www.rebeltech.org`; the API's `OIDC_WORDPRESS_ISSUER` without the trailing
  slash discovers it correctly (checked).
- **Token request.** The API sends its client secret in the token request body (`client_secret_post`), not in an
  `Authorization: Basic` header. On rebeltech.org WordPress core handles a Basic header on REST requests itself
  (application passwords) and answered the token exchange with `401 invalid_username` before the plugin saw it
  (found at the cutover, fixed in OwlPatchLibrary c3db949). The local run reproduces that core behaviour
  (`test/wordpress/opl-production-like.php`) and checks that Basic is refused and the API's request succeeds.
- **Not run here.** The real rebeltech.org install (its other plugins, WooCommerce roles, caching of
  `/wp-json/openid-connect/userinfo`) and a browser: the check drives the same redirects and forms by HTTP.

`isAdmin` is decided by the API from these claims on every login, never from the client. The
WordPress plugin added here derives `wp_admin` from the WordPress capability server-side, so it
cannot be set by the client.

If you choose claim names different from the defaults, set the matching `OIDC_WORDPRESS_CLAIM_*`
variables on the API (`deploy/make-env.sh` / `deploy/.env`) and change the claim keys in
`owl-oidc-claims.php` to match. Keep the two in step.

## The WordPress plugin

Use Automattic's **OpenID Connect Server** plugin
(<https://wordpress.org/plugins/openid-connect-server/>), which turns a WordPress install into an
OIDC provider. It already returns the WordPress `display_name` as the `name` claim, and exposes two
filters this cutover relies on: `oidc_registered_clients` (to register the patch-library client) and
`oidc_user_claims` (to add `wp_user_id` and `wp_admin`). The `owl-oidc-claims.php` commit below uses
both.

Install and configure it:

1. Install and activate **OpenID Connect Server** on `www.rebeltech.org`.
2. Generate the RSA key pair and make it available to the plugin (keep the private key outside the
   web root), per the plugin's README:
   - `openssl genrsa -out oidc.key 4096`
   - `openssl rsa -in oidc.key -pubout -out public.key`
   - define `OIDC_PRIVATE_KEY` and `OIDC_PUBLIC_KEY` in `wp-config.php` (e.g. from
     `file_get_contents()` of files outside the web root).
3. In `wp-config.php`, define the patch-library client settings the `owl-oidc-claims.php` plugin
   reads:
   - `OWL_OIDC_CLIENT_SECRET` — a strong random string (keep it out of version control).
   - `OWL_OIDC_REDIRECT_URI` — `https://patch.rebeltech.org/api/login/callback`.
4. The new API's OIDC settings must match (`deploy/.env` on the new host):
   - `OIDC_WORDPRESS_ISSUER` — the WordPress site's OIDC issuer URL (the OpenID Connect Server
     discovery base, `https://www.rebeltech.org`).
   - `OIDC_WORDPRESS_CLIENT_ID` — `owl-patch-library` (the client id `owl-oidc-claims.php`
     registers).
   - `OIDC_WORDPRESS_CLIENT_SECRET` — the same secret as `OWL_OIDC_CLIENT_SECRET`.
   - The redirect URI the API uses is `<PUBLIC_BASE_URL>/api/login/callback`; `PUBLIC_BASE_URL`
     must be `https://patch.rebeltech.org`.
5. Verify discovery works before cutover: fetch the issuer's
   `.well-known/openid-configuration` and confirm the authorize/token/userinfo endpoints resolve,
   and that a test login issues `wp_user_id`, `name` and `wp_admin` (an admin test account should
   see `wp_admin` true; a normal account false). The loop ran this against a local WordPress
   (`ci/full.d/61-wordpress-oidc.sh`, claims recorded above); repeat it on the real install here.

## The OwlServer cutover commits (branch `patch-library`)

Deploy these on `www.rebeltech.org` **at** cutover. They are each a single, reasoned commit, ready
to be turned into pull requests. None changes live behaviour until the OpenID Connect Server plugin
is active (commits 1 and 5) and the `OWL_PATCH_LIBRARY_CUTOVER` constant is set (commits 2–4).

1. **Add OIDC claims plugin for patch-library cutover** — adds
   `wp-content/plugins/owl-oidc-claims.php`. Registers the `owl-patch-library` OIDC client and adds
   the `wp_user_id` and `wp_admin` claims (asserting `name`). Inert until OpenID Connect Server is
   active. Activate the `OWL OIDC Claims` plugin after OpenID Connect Server, and define
   `OWL_OIDC_CLIENT_SECRET` and `OWL_OIDC_REDIRECT_URI` (step 3 above).
2. **Add 301 from /patch-library/* to the standalone site (cutover)** — in
   `shopkeeper-child/functions.php`, a `template_redirect` hook that 301-redirects
   `/patch-library` and every subpath to `https://patch.rebeltech.org/<rest>` (query preserved),
   e.g. `/patch-library/patches/latest` → `…/patches/latest`,
   `/patch-library/patch/<seoName>` → `…/patch/<seoName>`,
   `/patch-library/patches/my-patches` → `…/patches/my-patches`. Gated behind
   `OWL_PATCH_LIBRARY_CUTOVER`; the target host is overridable with `OWL_PATCH_LIBRARY_NEW_SITE`.
3. **Point the My Patches link at the standalone site (cutover)** — in
   `shopkeeper-child/functions.php`, the WooCommerce My-Account "My Patches" link resolves to
   `https://patch.rebeltech.org/patches/my-patches` instead of the WordPress path, so it does not
   depend on the 301. Gated behind `OWL_PATCH_LIBRARY_CUTOVER`.
4. **Retire the WordPress patch-library integration at cutover** — in
   `shopkeeper-child/functions.php`, disables the owlspa rewrite rule and SPA bundle/style
   registration when `OWL_PATCH_LIBRARY_CUTOVER` is set, so WordPress stops serving the SPA (the 301
   then handles those URLs). Adds header notes to `owl-api-bridge.php` and `owl-patch-uploader.php`
   marking them for **deactivation** at cutover (the new API owns login and uploads). The plugin
   code and the SPA page template and assets are left in place so the cutover is reversible.

5. **Let every WordPress role sign in through OIDC (owl-oidc-claims)** — in `owl-oidc-claims.php`, sets
   OpenID Connect Server's `oidc_minimal_capability` to `read`, so subscribers and shop customers can sign in (the
   plugin's default, `edit_posts`, refuses them), and corrects the header comment about `sub` and where the
   claims are returned. Deploy it together with commit 1 (it is part of the same plugin file); inert until
   OpenID Connect Server is active.

To enable the cutover behaviour (commits 2–4) in `wp-config.php`:

```php
define( 'OWL_PATCH_LIBRARY_CUTOVER', true );
// optional, defaults to https://patch.rebeltech.org:
define( 'OWL_PATCH_LIBRARY_NEW_SITE', 'https://patch.rebeltech.org' );
```

After setting it, flush WordPress rewrite rules (Settings → Permalinks, or `wp rewrite flush`) so
the owlspa rewrite rule is dropped.

## Host bring-up (the new patch.rebeltech.org box)

The stack is fully containerized, so the host needs only Docker, a TLS front end, swap and the data
disk — no PHP, Node or Mongo installed on the host. These are the steps that worked on a fresh
**Debian 13 (trixie), x86_64** EC2 instance (t3a.medium / t3.medium — **not** Graviton, the compiler
image is amd64-only; 20 GB gp3 root, ext4). Run as the login user (not root); `deploy/up.sh` writes
`DATA_DIR` as your uid.

1. **Base packages.**

   ```sh
   sudo apt-get update
   sudo apt-get install -y ca-certificates curl git
   ```

2. **Docker from Docker's apt repo.** On Debian 13, apt verifies with `sqv` (Sequoia), which wants an
   **ASCII-armored** key saved as `.asc` — do NOT `gpg --dearmor`, and hard-code the suite (`trixie`),
   because the `$VERSION_CODENAME` substitution can resolve empty on a fresh box and break the repo line.

   ```sh
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
   sudo chmod a+r /etc/apt/keyrings/docker.asc
   head -1 /etc/apt/keyrings/docker.asc   # must print: -----BEGIN PGP PUBLIC KEY BLOCK-----
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian trixie stable" \
     | sudo tee /etc/apt/sources.list.d/docker.list
   sudo apt-get update
   sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   ```

   On **Ubuntu** instead of Debian: use `.../linux/ubuntu` in the key URL and the repo line, and the
   Ubuntu codename (e.g. `noble`) in place of `trixie`.

3. **Docker group** (so docker runs without sudo). Group membership only takes effect in a new login,
   so **log out and back in** after this (a current shell still can't reach the socket; `newgrp docker`
   opens a subshell that can):

   ```sh
   sudo usermod -aG docker "$USER"
   # log out and back in, then:
   groups | tr ' ' '\n' | grep -x docker   # confirms: docker
   sudo systemctl enable --now docker       # ensure the daemon is running
   ```

4. **Swap** (4 GB; absorbs a rare two-at-once compile peak with `MAX_CONCURRENT=2` on 4 GB RAM):

   ```sh
   sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
   sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl --system
   free -h   # swap shows 4Gi
   ```

5. **The code and the compiler image.**

   ```sh
   git clone <OwlPatchLibrary repo URL> ~/OwlPatchLibrary   # or copy it over
   cd ~/OwlPatchLibrary
   docker pull "$(sed -n 's/^OWLPROGRAM_IMAGE=//p' compiler/image.conf | tr -d '\"')"
   ```

6. **TLS front end (Caddy — automatic Let's Encrypt).** The stack publishes only `127.0.0.1:8080`;
   Caddy terminates HTTPS and reverse-proxies to it (it sets `X-Forwarded-Proto`, which the stack's
   nginx trusts). DNS for `patch.rebeltech.org` must point at this host before Caddy can obtain a cert.

   ```sh
   sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo apt-get update && sudo apt-get install -y caddy
   # /etc/caddy/Caddyfile:
   #   patch.rebeltech.org {
   #       reverse_proxy 127.0.0.1:8080
   #   }
   sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
   patch.rebeltech.org {
       reverse_proxy 127.0.0.1:8080
   }
   EOF
   sudo systemctl reload caddy
   ```

7. **Env and bring the stack up** (see "Ordered steps" below for the OIDC values). `make-env.sh` reads
   these from the environment:

   ```sh
   sudo mkdir -p /opt/opl/data && sudo chown "$USER:$USER" /opt/opl/data
   export DATA_DIR=/opt/opl/data PUBLIC_BASE_URL=https://patch.rebeltech.org
   export WEB_BIND=127.0.0.1 WEB_PORT=8080
   export OIDC_WORDPRESS_ISSUER=https://www.rebeltech.org OIDC_WORDPRESS_CLIENT_ID=owl-patch-library
   export OIDC_WORDPRESS_CLIENT_SECRET=<same as OWL_OIDC_CLIENT_SECRET in wp-config.php>
   deploy/make-env.sh        # writes deploy/.env (mode 600); SESSION_SECRET generated
   deploy/up.sh              # builds web/api/compiler, starts all 4, waits for healthy
   curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz   # expect 200
   ```

**Security group / SSH:** the only public inbound rule is **443** (Caddy); do not open 22 to the
internet — use **SSM Session Manager** for admin access (or SSH only from a bastion's security group).
Outbound needs 80/443 (image/package pulls, OIDC to www, GitHub sources, ACME) and 53 (DNS).

**Housekeeping:** image rebuilds leave dangling layers — run `docker image prune -f` periodically and
watch `df -h` (the 4.9 GB compiler image plus base/built images is ~7 GB of the 20 GB disk).

## Ordered steps

1. **Stand up the new site** on its host: bring up the stack (`deploy/up.sh`; see `deploy/README.md`,
   DEL5) with `PUBLIC_BASE_URL=https://patch.rebeltech.org` and the `OIDC_WORDPRESS_*` settings
   above. Keep it on an internal name or IP for now (no public DNS yet).
2. **Copy the data** into the new site (see "Data copy" below) and run the parity check. Do not cut
   over until parity passes.
3. **Prepare WordPress as the OIDC provider**: install and configure OpenID Connect Server and its
   keys (steps 1–2 of "The WordPress plugin"); deploy OwlServer cutover commits 1 and 5 and activate the
   `OWL OIDC Claims` plugin; define `OWL_OIDC_CLIENT_SECRET` / `OWL_OIDC_REDIRECT_URI`. Verify
   discovery and a test login (step 5). None of this changes the live `/patch-library` yet.
4. **DNS and TLS for `patch.rebeltech.org`** (see below): point the name at the new host and
   obtain a certificate. Confirm the new site answers on its public name and a WordPress login works
   end to end.
5. **Flip the cutover**: deploy OwlServer cutover commits 2–4, set `OWL_PATCH_LIBRARY_CUTOVER` in
   `wp-config.php`, flush rewrite rules, and **deactivate** `owl-api-bridge.php` and
   `owl-patch-uploader.php`. From now on `/patch-library/...` 301-redirects to the new site and
   WordPress no longer serves the SPA.
6. **Verify**: old deep links (`/patch-library/patches/latest`, `/patch-library/patch/<seoName>`,
   `/patch-library/patches/my-patches`) land on the right page of the new site; the WooCommerce "My
   Patches" link goes to the new site; login, create, upload, edit, star, delete and My Patches all
   work on the new site against the WordPress OIDC provider.

## DNS and TLS for `patch.rebeltech.org`

- **DNS**: add an `A`/`AAAA` record (or `CNAME`) for `patch.rebeltech.org` pointing at the new
  host. The stack publishes only `127.0.0.1:${WEB_PORT}` (default 8080); TLS is terminated in front
  of `web` (`deploy/README.md`). Put the new host behind the same kind of TLS front end the rest of
  the site uses, forwarding to that loopback port, and passing `X-Forwarded-Proto` (the stack's
  nginx emits relative redirects and trusts that header).
- **TLS**: obtain a certificate for `patch.rebeltech.org` (e.g. a Let's Encrypt cert on the front
  end). The session cookie is `Secure`, so the site must be served over HTTPS; the OIDC redirect URI
  is `https://patch.rebeltech.org/api/login/callback`.
- Keep the old name working: WordPress still owns `www.rebeltech.org`, and the 301 (commit 2) keeps
  old `/patch-library/...` links alive by redirecting them to the new name.

## Data copy

The migration (DEL6) loads a copy of the live data — a Mongo dump, the `patch-files` uploads and the
existing builds — into the new stack's data directory, rewrites source URLs to the new storage, and
fills in the `users` collection and display names. It is `migrate/` (DEL6): `migrate/README.md`
gives the read-only commands that produce the copy ("Commands for the operator"), where to put it
("Layout"), and how to run the dry run, the apply and the parity check ("Running it").

- The live data comes only from the operator. ESC4 (`5527e90f`, operator) asked for the Mongo dump, the
  `patch-files` uploads, the existing builds, and the dump's shape. The operator supplied a subset (the whole
  patches collection and WordPress users, 10 upload directories, 10 SysEx builds); DEL6 is validated on it
  (`ci/full.d/92-parity-real.sh`, `migrate/README.md` "Running it"). The full copy, with all uploads and builds,
  is still to come: provide it before cutover so the parity check can cover every source and build.
- Run the migration with its dry run first, then for real, into the new host's data directory
  (`DATA_DIR`; `deploy/README.md`). Cut over only after the parity check passes (same patches per
  list and filter, every patch page renders, every source fetches, every live build exists, a sample
  recompiles).

## Rollback

The cutover is reversible. To roll back:

1. In `wp-config.php`, unset (or set to `false`) `OWL_PATCH_LIBRARY_CUTOVER`. This re-enables the
   owlspa rewrite rule and bundle registration, stops the 301, and returns the "My Patches" link to
   the WordPress path. Flush rewrite rules.
2. **Reactivate** `owl-api-bridge.php` and `owl-patch-uploader.php` so the old API's cookie auth and
   uploads work again.
3. Point `patch.rebeltech.org` DNS away (or leave the new site up but unreferenced); WordPress is
   serving the SPA from `/patch-library/...` again.
4. If you need to revert the commits rather than just toggle the constant: `git revert` each
   OwlServer cutover commit (newest first — "Retire…", "Point the My Patches link…",
   "Add 301…", then "Add OIDC claims plugin…"), and deactivate/remove the `OWL OIDC Claims` and
   OpenID Connect Server plugins. Reverting is not required for rollback — unsetting the constant is
   enough — but it removes the cutover code entirely.

Because the old plugins and the SPA page template and assets are left in the repo (only disabled or
annotated), rollback restores the previous behaviour without redeploying old code.
