'use strict';

const http = require('http');
const https = require('https');

const config = require('./config');

/**
 * The client of the compiler service (compiler/README.md: `POST /compile`, `GET /health`).
 *
 * `compile()` resolves to the service's answer for a compile that ran, successful or not:
 * `{ success, message, stdout, stderr, outputs, compiler }`. A request the service refuses because of the patch (400, 413,
 * 501: a file name or extension it does not take, a file too large, a compilation type not wired yet) is a failed
 * compile too, with the service's reason in `stderr`. Anything that means "try later" is thrown as a public error
 * for lib/error-response.js: the service is busy (503, with `retryAfter`), cannot be reached, or did not answer
 * within the client time-out (502, 504).
 */

const BUSY_MESSAGE = 'The compiler is busy. Please try again in a minute.';
const UNAVAILABLE_MESSAGE = 'The compiler is not available. Please try again later.';
const TIMEOUT_MESSAGE = 'The compiler did not answer in time. Please try again later.';

// `reason` is logged, not sent: the client only learns that it should try again.
const unavailable = (status, message, { reason, ...extra } = {}) => {
  if (reason) {
    process.stderr.write(`compiler: ${reason}\n`);
  }
  return Object.assign({ public: true, status, message }, extra);
};

/** `id` as the compiler wants it: a whole number (the PHP builder used intval()). */
const toInt = value => {
  if (typeof value === 'number') {
    return value;
  }
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? value : n;
};

/**
 * The `POST /compile` body for a patch and its source files.
 *
 * @param {Object} patch - as stored: name, compilationType, inputs, outputs, parameters
 * @param {Array<{name: string, content: Buffer}>} files - in the patch's order; the first is the main file
 * @param {{compilationType: string, targets?: Array<string>, main?: string}} options
 * @return {Object}
 */
const toRequest = (patch, files, { compilationType, targets, main, platform } = {}) => {
  const body = {
    name: patch.name,
    compilationType,
    parameters: (patch.parameters || []).map(({ id, name, io, type }) => ({ id: toInt(id), name, io, type })),
    files: files.map(file => ({ name: file.name, content: Buffer.from(file.content).toString('base64') })),
  };
  [ 'inputs', 'outputs' ].forEach(key => {
    if (patch[key] !== undefined && patch[key] !== null && patch[key] !== '') {
      body[key] = toInt(patch[key]);
    }
  });
  if (platform !== undefined) {
    body.platform = platform;
  }
  if (main !== undefined) {
    body.main = main;
  }
  if (targets !== undefined) {
    body.targets = targets;
  }
  return body;
};

/**
 * The `POST /compile` body for a composition (compiler/src/composition.js): its descriptor and, for each box id, the
 * box's sources, `{ main, files: [{ name, content: Buffer }] }`.
 */
const toCompositionRequest = ({ name, descriptor, boxes, targets, platform }) => {
  const body = { name, compilationType: 'composition', descriptor, boxes: {} };
  Object.keys(boxes).forEach(id => {
    body.boxes[id] = {
      main: boxes[id].main,
      files: boxes[id].files.map(file => ({ name: file.name, content: Buffer.from(file.content).toString('base64') })),
    };
  });
  if (targets !== undefined) {
    body.targets = targets;
  }
  if (platform !== undefined) {
    body.platform = platform;
  }
  return body;
};

/**
 * One HTTP request to the service. Resolves to { status, headers, body } with `body` parsed as JSON (or null);
 * rejects with a public 502 or 504 error.
 */
const send = (method, path, body, { url = config.compiler.url, timeoutMs = config.compiler.clientTimeoutSeconds * 1000 } = {}) =>
  new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url + path);
    } catch (e) {
      return reject(unavailable(502, UNAVAILABLE_MESSAGE, { reason: `bad COMPILER_URL ${url}` }));
    }
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const transport = target.protocol === 'https:' ? https : http;
    let settled = false;
    const done = (fn, value) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        fn(value);
      }
    };
    const req = transport.request(target, { method, headers }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > config.compiler.maxResponseBytes) {
          req.destroy();
          return done(reject, unavailable(502, UNAVAILABLE_MESSAGE, { reason: 'compiler answer too large' }));
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch (e) { /* not JSON */ }
        done(resolve, { status: res.statusCode, headers: res.headers, body: parsed });
      });
      res.on('error', () => done(reject, unavailable(502, UNAVAILABLE_MESSAGE, { reason: 'compiler answer cut off' })));
    });
    // The whole exchange, not only an idle socket: a compile sends nothing until it is finished.
    const timer = setTimeout(() => {
      req.destroy();
      done(reject, unavailable(504, TIMEOUT_MESSAGE));
    }, timeoutMs);
    req.on('error', err => done(reject, unavailable(502, UNAVAILABLE_MESSAGE, { reason: err.code || err.message })));
    req.end(payload || undefined);
  });

/**
 * Compiles: sends the request, maps the answer (see the top of this file).
 *
 * @param {Object} request - from toRequest
 * @param {Object} [options] - { url, timeoutMs }, for tests
 * @return {Promise<{success: boolean, message: string, stdout: string, stderr: string, outputs: Object, boxErrors: (Object[]|undefined)}>}
 */
const compile = async (request, options = {}) => {
  // The service of the request's platform (OWL2 when it names none).
  const url = options.url || config.compiler.urls[request.platform || 'OWL2'] || config.compiler.url;
  const { status, headers, body } = await send('POST', '/compile', request, Object.assign({}, options, { url }));
  if (status === 200 && body && typeof body.success === 'boolean') {
    // `boxErrors` ([ { box, errors: [ string ] } ]) is added when a composition failed on errors in its boxes' sources.
    const answer = {
      success: body.success,
      message: body.message || (body.success ? 'Compilation succeeded.' : 'Compilation failed.'),
      stdout: body.stdout || '',
      stderr: body.stderr || '',
      outputs: (body.success && body.outputs) || {},
      // The platform, pinned image and OwlProgram commit the service reports (null from an older service).
      compiler: body.compiler && typeof body.compiler === 'object' ? body.compiler : null,
    };
    if (!body.success && Array.isArray(body.boxErrors) && body.boxErrors.length) {
      answer.boxErrors = body.boxErrors;
    }
    return answer;
  }
  if (status === 503) {
    const retryAfter = headers['retry-after'];
    throw unavailable(503, BUSY_MESSAGE, retryAfter ? { retryAfter } : {});
  }
  if ((status === 400 || status === 413 || status === 501) && body && body.message) {
    return { success: false, message: 'Compilation failed.', stdout: '', stderr: String(body.message) + '\n', outputs: {}, compiler: null };
  }
  throw unavailable(502, UNAVAILABLE_MESSAGE, { reason: `compiler answered HTTP ${status}` });
};

/** `GET /health`: { ok, running, maxConcurrent, timeoutS }. */
const health = async options => {
  const { status, body } = await send('GET', '/health', undefined, options);
  if (status !== 200 || !body) {
    throw unavailable(502, UNAVAILABLE_MESSAGE, { reason: `compiler answered HTTP ${status}` });
  }
  return body;
};

module.exports = {
  toRequest,
  toCompositionRequest,
  compile,
  health,
  BUSY_MESSAGE,
  UNAVAILABLE_MESSAGE,
  TIMEOUT_MESSAGE,
};
