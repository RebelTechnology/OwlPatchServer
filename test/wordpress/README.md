# Local WordPress OIDC provider

A local WordPress acting as the OIDC provider, run for real to exercise the API's WordPress login
end to end. Used by `ci/full.d/61-wordpress-oidc.sh`.

- `docker-compose.yml`: `mariadb:10.11`, `wordpress:6-php8.2-apache` (published on `127.0.0.1:<port>` only) and a
  `wordpress:cli-php8.2` wp-cli service. No named volumes (the database is a tmpfs; wp-cli shares WordPress's files
  with `volumes_from`).
- `setup.sh up|down|logs`: stages Automattic's OpenID Connect Server 2.0.3 (downloaded once from
  downloads.wordpress.org into `$OPL_ROOT/.cache/owl-wp`, sha256 pinned in the script), the claims plugin copied
  from the OwlServer worktree (`$OWLSERVER_DIR`, default `../OwlServer`) and a fresh RSA key pair; starts the
  compose project (named after `$OPL_SESSION`); installs WordPress with wp-cli, activates both plugins and creates
  `wpadmin` (administrator, "Åsa Admin") and `zoe` (subscriber, "Zoë Müller"). Passwords and ids go to
  `<outdir>/wp.env`. It also mounts `opl-production-like.php` as a must-use plugin and creates an application
  password for `wpadmin`, so that this HTTP site handles `Authorization: Basic` on REST requests as the live HTTPS
  site does: core answers a client_secret_basic token request with its own 401 `invalid_username`, and only
  client_secret_post (what the API sends, c3db949) reaches the plugin. Without that, 61 passed with the API on
  client_secret_basic, which failed on the live site.
- `flow.js`: the browser-equivalent flow by scripted HTTP (cookie jars, redirects followed by hand, the login and
  consent forms read from the HTML): WordPress login, the API's `/api/login`, WordPress's authorize endpoint and
  consent form, `/api/login/callback`, `/api/me`, create and star a patch, logout. It also does its own code
  exchange to record the claims WordPress issues (`claims.json`), first checking that client_secret_basic is
  refused with core's 401.

The issuer is plain `http://127.0.0.1:<port>`: OpenID Connect Server does not require HTTPS, so no TLS proxy is
used. Run it by hand: `ci/full.d/61-wordpress-oidc.sh` (about 30 s once the images are present).
