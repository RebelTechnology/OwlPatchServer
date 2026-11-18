'use strict';
// Service configuration, from the environment. Runs on the image's Node 12 (emsdk's node), so no
// `?.` or `??` anywhere in src/.

// The live patch-builder.php killed a compile after 80 s; that is the floor, never less.
const MIN_TIMEOUT_S = 80;
const DEFAULT_TIMEOUT_S = 180;

function intFromEnv(env, key, dflt) {
  const raw = env[key];
  if (raw === undefined || raw === '') return dflt;
  if (!/^[0-9]+$/.test(raw)) throw new Error(key + ' must be a whole number, got "' + raw + '"');
  return parseInt(raw, 10);
}

function load(env) {
  env = env || process.env;
  const cfg = {
    host: env.COMPILER_HOST || '0.0.0.0', // inside the container; only the compose network reaches it
    port: intFromEnv(env, 'COMPILER_PORT', 8080),
    owlDir: env.OWL_DIR || '/owl',
    jobsDir: env.COMPILER_JOBS_DIR || '/jobs',
    make: env.COMPILER_MAKE || 'make',
    python2: env.COMPILER_PYTHON2 || 'python2.7', // hvcc
    python3: env.COMPILER_PYTHON3 || 'python3', // zipdir.py
    // web.mk's minifier (types.js says why it is not OwlProgram's own).
    minifier: env.COMPILER_MINIFIER || '/opt/emsdk/upstream/emscripten/node_modules/terser/bin/terser',
    timeoutS: intFromEnv(env, 'COMPILE_TIMEOUT', DEFAULT_TIMEOUT_S),
    maxConcurrent: intFromEnv(env, 'COMPILER_MAX_CONCURRENT', 2),
    keepJobs: env.COMPILER_KEEP_JOBS === '1',
    maxBodyBytes: intFromEnv(env, 'COMPILER_MAX_BODY', 16 * 1024 * 1024),
    maxFileBytes: intFromEnv(env, 'COMPILER_MAX_FILE', 256 * 1024),
    maxFiles: intFromEnv(env, 'COMPILER_MAX_FILES', 32),
    maxLogBytes: intFromEnv(env, 'COMPILER_MAX_LOG', 1024 * 1024),
  };
  if (cfg.timeoutS < MIN_TIMEOUT_S) {
    throw new Error('COMPILE_TIMEOUT is ' + cfg.timeoutS + ' s; it must be at least ' + MIN_TIMEOUT_S + ' s');
  }
  if (cfg.maxConcurrent < 1) throw new Error('COMPILER_MAX_CONCURRENT must be at least 1');
  return cfg;
}

module.exports = { load, MIN_TIMEOUT_S, DEFAULT_TIMEOUT_S };
