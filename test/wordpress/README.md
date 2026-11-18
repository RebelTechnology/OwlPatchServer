# Local WordPress OIDC provider

The WordPress side of the cutover (`docs/cutover.md`) run for real, locally: DEL2's deferred check. Used by
`ci/full.d/61-wordpress-oidc.sh`.

- `docker-compose.yml`: `mariadb:10.11`, `wordpress:6-php8.2-apache` (published on `127.0.0.1:<port>` only) and a
  `wordpress:cli-php8.2` wp-cli service. No named volumes (the database is a tmpfs; wp-cli shares WordPress's files
  with `volumes_from`).
- `setup.sh up|down|logs`: stages Automattic's OpenID Connect Server 2.0.3 (downloaded once from
  downloads.wordpress.org into `$LOOP_ROOT/.cache/owl-wp`, sha256 pinned in the script), the claims plugin copied
  from the OwlServer worktree (`$OWLSERVER_DIR`, default `../OwlServer`) and a fresh RSA key pair; starts the
  compose project (named after `$LOOP_SESSION`); installs WordPress with wp-cli, activates both plugins and creates
  `wpadmin` (administrator, "Åsa Admin") and `zoe` (subscriber, "Zoë Müller"). Passwords and ids go to
  `<outdir>/wp.env`.
- `flow.js`: the browser-equivalent flow by scripted HTTP (cookie jars, redirects followed by hand, the login and
  consent forms read from the HTML): WordPress login, the API's `/api/login`, WordPress's authorize endpoint and
  consent form, `/api/login/callback`, `/api/me`, create and star a patch, logout. It also does its own code
  exchange to record the claims WordPress issues (`claims.json`).

The issuer is plain `http://127.0.0.1:<port>`: OpenID Connect Server does not require HTTPS, so no TLS proxy is
used. Run it by hand: `ci/full.d/61-wordpress-oidc.sh` (about 30 s once the images are present).
