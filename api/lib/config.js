'use strict';

const joi = require('joi');

[
  'NODE_ENV',
  'API_PORT',
  'MONGO_CONNECTION_STRING',
  'MONGO_COLLECTION',
  'PUBLIC_BASE_URL',
  'SESSION_SECRET',
  'UPLOAD_PATH',
  'C_PATH',
  'SYSEX_PATH',
  'JS_PATH',
].forEach(name => {
  if (!process.env[name]) {
    throw new Error(`Environment variable ${name} is missing!`);
  }
});

const flag = (name, fallback) => {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return fallback;
  }
  return !/^(0|false|no|off)$/i.test(value);
};

const int = (name, fallback) => {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : parseInt(value, 10);
};

const compileTimeout = int('COMPILE_TIMEOUT', 180);

const publicBaseUrl = process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');

/**
 * An OIDC provider is enabled when OIDC_<NAME>_ISSUER is set; its client id and secret are then required.
 * The redirect URI is the same for every provider (the API's /login/callback behind the /api proxy).
 */
const provider = (name, defaults) => {
  const prefix = `OIDC_${name.toUpperCase()}_`;
  const env = key => process.env[prefix + key];
  const issuer = env('ISSUER') || defaults.issuer;
  if (!issuer) {
    return null;
  }
  return {
    issuer,
    clientId: env('CLIENT_ID'),
    clientSecret: env('CLIENT_SECRET'),
    redirectUri: env('REDIRECT_URI') || `${publicBaseUrl}/api/login/callback`,
    scope: env('SCOPE') || 'openid profile email',
    claims: {
      wpUserId: env('CLAIM_WP_USER_ID') || defaults.claims.wpUserId,
      displayName: env('CLAIM_DISPLAY_NAME') || defaults.claims.displayName,
      admin: env('CLAIM_ADMIN') || defaults.claims.admin,
    },
  };
};

const providers = {};
// Google is only enabled when its client id is given (the issuer is fixed).
const wordpress = provider('wordpress', {
  claims: { wpUserId: 'wp_user_id', displayName: 'name', admin: 'wp_admin' },
});
if (wordpress) {
  providers.wordpress = wordpress;
}
if (process.env.OIDC_GOOGLE_CLIENT_ID || process.env.OIDC_GOOGLE_ISSUER) {
  const google = provider('google', {
    issuer: 'https://accounts.google.com',
    claims: { wpUserId: null, displayName: 'name', admin: null },
  });
  if (google) {
    providers.google = google;
  }
}

const config = {
  env: process.env.NODE_ENV,
  api: {
    port: process.env.API_PORT,
  },
  publicBaseUrl,
  mongo: {
    connectionString: process.env.MONGO_CONNECTION_STRING,
    collection: process.env.MONGO_COLLECTION,
  },
  session: {
    secret: process.env.SESSION_SECRET,
    cookieName: process.env.SESSION_COOKIE_NAME || 'opl_session',
    idleSeconds: int('SESSION_IDLE_SECONDS', 7 * 24 * 3600),
    // Always on in production. Browsers accept Secure cookies from 127.0.0.1 and localhost
    // over plain http; switch off only for a development host that is neither.
    cookieSecure: flag('SESSION_COOKIE_SECURE', true),
  },
  oidc: {
    providers,
  },
  uploads: {
    path: process.env.UPLOAD_PATH,
    maxFileBytes: int('UPLOAD_MAX_FILE_BYTES', 256000),
    maxFiles: int('UPLOAD_MAX_FILES', 20),
    maxAvatarBytes: int('UPLOAD_MAX_AVATAR_BYTES', 200000),
    // Collection media (lib/collection-media.js); the proxy's body limit is 10 MB.
    maxCollectionImageBytes: int('UPLOAD_MAX_COLLECTION_IMAGE_BYTES', 2000000),
    maxCollectionAudioBytes: int('UPLOAD_MAX_COLLECTION_AUDIO_BYTES', 8000000),
    tmpMaxAgeSeconds: int('UPLOAD_TMP_MAX_AGE_SECONDS', 24 * 3600),
  },
  // Where builds are stored and served from (lib/patch-build.js): the same layout as the PHP builder's.
  builds: {
    sysexPath: process.env.SYSEX_PATH,
    cPath: process.env.C_PATH,
    jsPath: process.env.JS_PATH,
    jsBuildType: process.env.JS_BUILD_TYPE || 'min',
  },
  // The compiler service (compiler/README.md, lib/compiler-client.js). `timeoutSeconds` is the service's own
  // COMPILE_TIMEOUT (set the same value on both); the client waits strictly longer, so a slow compile is
  // answered by the service (HTTP 200, success: false) and not cut off by the API.
  compiler: {
    url: (process.env.COMPILER_URL || 'http://compiler:8080').replace(/\/+$/, ''),
    // One compiler service per platform, each on its own pinned OwlProgram image (compiler/image.conf).
    // `url` is OWL2's.
    urls: {
      OWL2: (process.env.COMPILER_URL || 'http://compiler:8080').replace(/\/+$/, ''),
      OWL3: (process.env.COMPILER_URL_OWL3 || 'http://compiler-owl3:8080').replace(/\/+$/, ''),
    },
    timeoutSeconds: compileTimeout,
    clientTimeoutSeconds: int('COMPILER_CLIENT_TIMEOUT', compileTimeout + 30),
    maxResponseBytes: int('COMPILER_MAX_RESPONSE', 64 * 1024 * 1024),
  },
  // What a build with no build record was made with: every <seoName>.syx from before the platforms existed
  // counts as an OWL2 build with this image (compiler/image.conf, LEGACY_OWL2_*).
  legacyBuild: {
    compilerImage: process.env.LEGACY_COMPILER_IMAGE || 'ghcr.io/rebeltechnology/owlprogram:owl2@sha256:1feb17cd1283b4219f9b525025edb5824d4512971199e7fb00f8f1bdc285cd2d',
    compilerCommit: process.env.LEGACY_COMPILER_COMMIT || 'e7f70b5083b2c39b8bb5c32046d2cce0623050e9',
  },
  // Sources of a patch kept on GitHub are read through its contents API (overridable for tests).
  github: {
    apiUrl: (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, ''),
    timeoutSeconds: int('GITHUB_TIMEOUT', 20),
  },
};

const providerSchema = joi.object().keys({
  issuer: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
  clientId: joi.string().required(),
  clientSecret: joi.string().required(),
  redirectUri: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
  scope: joi.string().required(),
  claims: joi.object().keys({
    wpUserId: joi.string().allow(null),
    displayName: joi.string().required(),
    admin: joi.string().allow(null),
  }).required(),
});

const configSchema = joi.object().keys({
  env: joi.string().valid([ 'staging', 'production' ]).required(),
  api: joi.object().keys({
    port: joi.number().min(1024).max(65535).required(),
  }).required(),
  publicBaseUrl: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
  mongo: joi.object().keys({
    connectionString: joi.string().required(),
    collection: joi.string().required(),
  }),
  session: joi.object().keys({
    secret: joi.string().min(16).required(),
    cookieName: joi.string().regex(/^[A-Za-z0-9_-]+$/).required(),
    idleSeconds: joi.number().integer().min(60).required(),
    cookieSecure: joi.boolean().required(),
  }).required(),
  oidc: joi.object().keys({
    providers: joi.object().keys({
      wordpress: providerSchema,
      google: providerSchema,
    }).required(),
  }).required(),
  uploads: joi.object().keys({
    path: joi.string().required(),
    maxFileBytes: joi.number().integer().min(1).required(),
    maxFiles: joi.number().integer().min(1).required(),
    maxAvatarBytes: joi.number().integer().min(1).required(),
    maxCollectionImageBytes: joi.number().integer().min(1).required(),
    maxCollectionAudioBytes: joi.number().integer().min(1).required(),
    tmpMaxAgeSeconds: joi.number().integer().min(60).required(),
  }).required(),
  builds: joi.object().keys({
    sysexPath: joi.string().required(),
    cPath: joi.string().required(),
    jsPath: joi.string().required(),
    jsBuildType: joi.string().valid([ 'min', 'js' ]).required(),
  }).required(),
  compiler: joi.object().keys({
    url: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
    urls: joi.object().keys({
      OWL2: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
      OWL3: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
    }).required(),
    timeoutSeconds: joi.number().integer().min(1).required(),
    clientTimeoutSeconds: joi.number().integer().min(1).required(),
    maxResponseBytes: joi.number().integer().min(1024).required(),
  }).required(),
  legacyBuild: joi.object().keys({
    compilerImage: joi.string().required(),
    compilerCommit: joi.string().required(),
  }).required(),
  github: joi.object().keys({
    apiUrl: joi.string().uri({ scheme: [ 'http', 'https' ] }).required(),
    timeoutSeconds: joi.number().integer().min(1).required(),
  }).required(),
});

// Validate configuration
joi.validate(config, configSchema, err => {
  if (err) {
    throw err;
  }
});

// The API must give up strictly after the compiler does (compiler/README.md: every client time-out in front of
// it must be longer).
if (config.compiler.clientTimeoutSeconds <= config.compiler.timeoutSeconds) {
  throw new Error(`COMPILER_CLIENT_TIMEOUT (${config.compiler.clientTimeoutSeconds} s) must be longer than COMPILE_TIMEOUT (${config.compiler.timeoutSeconds} s).`);
}

module.exports = config;
