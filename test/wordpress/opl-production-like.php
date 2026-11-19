<?php
/**
 * Plugin Name: OPL production-like
 * Description: Test site only (test/wordpress). Makes this plain-HTTP WordPress answer an `Authorization: Basic` REST request the way the live site does.
 *
 * On rebeltech.org, core handles `Authorization: Basic` on REST requests itself (application passwords): a Basic
 * header naming no WordPress user is answered with core's `invalid_username` 401 before the OpenID Connect Server
 * plugin's token endpoint runs, so a client_secret_basic token request fails there. A stock local WordPress does not
 * do that, for three reasons, each undone here or in setup.sh:
 *
 * 1. Application passwords are only available over SSL or when the environment type is 'local'
 *    (wp_is_application_passwords_supported()). The live site is HTTPS; this one is HTTP on 127.0.0.1. The two
 *    filters below make them available, as they are there.
 * 2. Core only checks them once one has been created (the `using_application_passwords` option). setup.sh creates
 *    one for the administrator, as the live site has.
 * 3. Core reports a failed application-password check from the `rest_authentication_errors` filter at priority 90,
 *    but only if the current user was determined during the REST request before that. Stock WordPress determines
 *    it later (rest_cookie_check_errors, priority 100), so the error is dropped; the live site answered with it, so
 *    something there (one of its plugins) reads the current user earlier. The filter at priority 10 below does that.
 */
add_filter( 'wp_is_application_passwords_available', '__return_true', 99 );
add_filter( 'wp_is_application_passwords_available_for_user', '__return_true', 99 );
add_filter(
	'rest_authentication_errors',
	function ( $result ) {
		wp_get_current_user();
		return $result;
	},
	10
);
