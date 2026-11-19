'use strict';

const { Issuer } = require('openid-client');

const config = require('./config');

const clients = new Map(); // provider name -> Promise<Client>

/**
 * The OpenID client of a configured provider (discovered once, then cached; a failed discovery
 * is retried on the next login).
 *
 * @param {string} name - 'wordpress' or 'google'
 * @return {Promise<Client>}
 */
const getClient = name => {
  const settings = config.oidc.providers[name];
  if (!settings) {
    return Promise.reject(new Error(`Unknown provider ${name}.`));
  }
  if (!clients.has(name)) {
    const promise = Issuer.discover(settings.issuer).then(issuer => new issuer.Client({
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      redirect_uris: [ settings.redirectUri ],
      response_types: [ 'code' ],
      // Send the client secret in the token request body, not the Authorization header.
      // WordPress core intercepts `Authorization: Basic` (application-password / basic-auth)
      // before the OpenID Connect Server plugin sees it, so client_secret_basic is rejected
      // with core's own `invalid_username` 401. client_secret_post reaches the plugin.
      token_endpoint_auth_method: 'client_secret_post',
    }));
    promise.catch(() => clients.delete(name));
    clients.set(name, promise);
  }
  return clients.get(name);
};

const truthy = value => value === true || value === 1 || (typeof value === 'string' && /^(1|true|yes)$/i.test(value));

/**
 * Turns a provider's ID token claims into what the user store needs. `isAdmin` is decided here, from
 * the claims, on every login: the configured admin claim, or (WordPress) the `administrator` role in a
 * `roles` claim. The Google provider has no admin claim, so its users are never admins.
 *
 * @param {string} name
 * @param {Object} claims
 * @return {{provider: string, subject: string, wpUserId: (number|undefined), displayName: string, isAdmin: boolean}}
 */
const loginFromClaims = (name, claims) => {
  const settings = config.oidc.providers[name];
  const login = { provider: name, subject: String(claims.sub), displayName: '', isAdmin: false };
  const display = claims[settings.claims.displayName] || claims.name || claims.preferred_username;
  if (typeof display === 'string') {
    login.displayName = display.trim().slice(0, 255);
  }
  if (settings.claims.wpUserId) {
    const id = Number(claims[settings.claims.wpUserId]);
    if (!Number.isInteger(id) || id < 1) {
      throw new Error(`The ${name} provider did not send a valid ${settings.claims.wpUserId} claim.`);
    }
    login.wpUserId = id;
  }
  if (settings.claims.admin) {
    login.isAdmin = truthy(claims[settings.claims.admin]) ||
      (Array.isArray(claims.roles) && claims.roles.includes('administrator'));
  }
  return login;
};

module.exports = { getClient, loginFromClaims };
