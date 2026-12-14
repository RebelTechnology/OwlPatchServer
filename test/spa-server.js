#!/usr/bin/env node
'use strict';
// Serves the built SPA (spa/dist) at / next to the fixture mock of /api, for the browser checks.
// Binds 127.0.0.1; GET and HEAD only (except POST /api/logout, stubbed). No dependencies.
//
//   node test/spa-server.js [--port N] [--port-file FILE] [--fixtures snapshot|synthetic|auto] [--dist DIR]
//
// --port 0 (the default) picks a free port; the port is printed and, with --port-file,
// written to FILE once the server listens.
//
// Routes:
//   /api/me                              "not logged in" ({ loggedIn: false }); the SPA calls it on
//                                        load (there is no OIDC provider here)
//   /api/me with the cookie mock_user=1  a signed-in user, and /api/me/devices (GET, POST, DELETE) as an
//                                        in-memory list that starts with two devices (for the Play tab)
//   /api/compositions                    the user's saved compositions (docs/api.md) as an in-memory list, for the signed-in
//                                        mock user: GET, POST, GET /<id> and PUT /<id>, with the body checked by the API's
//                                        own api/lib/composition.js
//                                        POST /<id>/build: a stand-in for the compile service (no compiler here). The
//                                        library patch Synthetic_Rack_Button has no source, so a box made from it
//                                        fails the build and is named; any other composition builds, and its "built
//                                        patch" is the fixture Synthetic_Gain, which has a device and a web build
//   /api/me with the cookie mock_user=editor   a signed-in editor (isEditor), who may use the collections routes below
//   /api/collections*                    the collections API (docs/api.md) as an in-memory store, starting empty:
//                                        GET for everybody (drafts only for the editor), POST/PUT/DELETE and
//                                        /collections/media uploads for the editor cookie; an upload is not
//                                        stored, it answers one fixed image or audio file
//   /api/builds/:id?platform=OWL3       for the signed-in mock user: 202 with Retry-After: 1 and a job, then 200 with a
//                                        small file once /api/builds/:id/status has answered `compiling` once and then
//                                        `ready` (the on-demand OWL3 build, docs/api.md); anonymous: 404. OWL2 builds
//                                        come from the fixtures, and for a mock patch with sysExAvailable the same file. /api/_mock/builds lists the requests as JSON.
//   /api/patch/?seoName=...              the fixture, plus `builds` (an OWL2 build made with OwlProgram v24.1) and,
//                                        for the signed-in mock user, `buildFailures` (a failed OWL2 compile with a log)
//   /api/patch/?seoName=Publish_Draft, Publish_Ready and PUT /api/patch/<id> (signed-in mock user only): two private
//                                        patches of that user for the publish-checklist smoke, in memory. A PUT
//                                        that publishes is checked with the API's own api/lib/publish-check.js
//   /api/runs (POST, signed-in mock user), /api/runs/<patchId> (GET)   the device runs in memory. A POST
//                                        takes the compiler from `mockCompiler` (v24.1 or v24.2) when given, else v24.1;
//                                        a GET answers the latest run per device and compiler, and the rises in CPU
//                                        between two compilers (5 points or more), like the API
//   /api/me with the cookie mock_user=owner   a signed-in user (wpUserId 7) who is also the author of the synthetic
//                                        web patch, and mock_user=other one who is not (wpUserId 8), for the record-a-clip
//                                        smoke: POST/DELETE/GET /api/patch/<id>/preview-audio keep the clip in memory,
//                                        for the owner only, and the patch then has `previewAudioUrl`
//   /api/logout (POST)                   204, the session-end stub
//   /api/login*                          the OIDC chooser targets; not exercised headless, answered
//                                        with 204 so a stray navigation does not 404
//   /api/*, /wp-content/uploads/patch-files/*   the fixture mock (test/fixtures/serve.js)
//   /*                                   files from dist; any other path gets index.html (the SPA's
//                                        routes, which now live at /), like the new site

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { createHandler } = require('./fixtures/serve');

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
const port = parseInt(opt('port', '0'), 10);
const portFile = opt('port-file', null);
const dist = path.resolve(opt('dist', path.join(__dirname, '../spa/dist')));
const BASE = '/';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject', '.otf': 'font/otf', '.mp3': 'audio/mpeg',
};

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error(`no ${dist}/index.html: build the SPA first (cd spa && npm run build)`);
  process.exit(2);
}
const mock = createHandler(opt('fixtures', undefined));

function sendFile(res, file, head) {
  const body = fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length });
  res.end(head ? undefined : body);
}

const devices = [
  { id: 'dev1', key: 'port:OWL-MIDI-1', name: 'OWL-MIDI-1', firmware: 'OWL Modular v21.2', createdAt: '2026-01-01T00:00:00.000Z', lastConnectedAt: '2026-01-02T00:00:00.000Z' },
  { id: 'dev2', key: 'port:OWL-MIDI-2', name: 'OWL-MIDI-2', createdAt: '2026-01-01T00:00:00.000Z', lastConnectedAt: '2026-01-01T00:00:00.000Z' },
];

// Two private patches owned by the mock user (wpUserId 7), for test/smoke-publish.sh. `Publish_Draft` fails every
// publish check; `Publish_Ready` passes them all (it has a SysEx build). PUT checks a publish like the real API.
const publishCheck = require('../api/lib/publish-check');
const mockPatch = (id, seoName, extra) => Object.assign({
  _id: id, name: seoName, seoName, author: { wordpressId: 7, name: 'Mock User' }, published: false, tags: [], starList: [],
  github: [], description: '', instructions: '', inputs: 2, outputs: 2, compilationType: 'cpp', downloadCount: 0,
  creationTimeUtc: 1700000000000, parameters: publishCheck.DEFAULT_PARAMETERS.map(x => Object.assign({}, x)),
  sysExAvailable: false, jsAvailable: false, cAvailable: false, builds: {},
}, extra);
const mockPatches = {
  Publish_Draft: mockPatch('0123456789abcdef01234567', 'Publish_Draft', {}),
  Publish_Ready: mockPatch('0123456789abcdef01234568', 'Publish_Ready', {
    description: 'A ready patch', instructions: 'Turn the knobs',
    parameters: [ { id: 0, name: 'Cutoff', io: 'input', type: 'float' } ],
    sysExAvailable: true, builds: { OWL2: { compiler: 'OwlProgram v24.1' } },
  }),
};

// For test/smoke-fork.sh: a published patch by another author (`Fork_Source`), and a published one sharing a
// tag with it (`Fork_Sibling`). POST /api/patch/:id/fork makes a private copy of the mock user's, as the real API does.
Object.assign(mockPatches, {
  Fork_Source: mockPatch('0123456789abcdef01234569', 'Fork_Source', {
    published: true, author: { wordpressId: 8, name: 'Other Author' }, tags: [ 'delay', 'lofi' ],
    description: 'A source patch', instructions: 'Turn the knobs',
  }),
  Fork_Sibling: mockPatch('0123456789abcdef0123456a', 'Fork_Sibling', {
    published: true, author: { wordpressId: 9, name: 'Third Author' }, tags: [ 'Delay' ],
  }),
});
const related = require('../api/lib/related');
let forkSerial = 0;
const withForkCount = patch => Object.assign({}, patch, { forkCount: Object.values(mockPatches).filter(x => x.forkOf && x.forkOf._id === patch._id).length });

// The preview audio kept per patch id, in memory: { type, version, bytes }.
const previews = {};
let previewSerial = 0;
const MOCK_MAX_PREVIEW = 4000000;
const previewUrl = id => (previews[id] ? `/api/patch/${id}/preview-audio?v=${previews[id].version}` : undefined);

// The audio file inside a multipart body, found like a real parser would: after the part's blank line, up to the
// closing boundary.
function multipartFile(body, contentType) {
  const boundary = (contentType.match(/boundary=([^;]+)/) || [])[1];
  if (!boundary) return null;
  const start = body.indexOf('\r\n\r\n');
  const end = body.lastIndexOf('\r\n--' + boundary);
  return start >= 0 && end > start ? body.subarray(start + 4, end) : null;
}

// POST, DELETE and GET /api/patch/<id>/preview-audio. The owner is the mock user with the cookie mock_user=owner.
function handlePreviewAudio(req, res, id, owner) {
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method === 'GET') {
    const kept = previews[id];
    if (!kept) return json(404, { success: false, status: 404, message: 'Preview audio not found.' });
    res.writeHead(200, { 'Content-Type': kept.type, 'Content-Length': kept.bytes.length });
    return res.end(kept.bytes);
  }
  if (!owner) return json(401, { success: false, status: 401, message: 'You are not authorized to edit this patch.' });
  if (req.method === 'DELETE') { delete previews[id]; return json(200, { success: true }); }
  const chunks = [];
  req.on('data', d => chunks.push(d));
  return req.on('end', () => {
    const bytes = multipartFile(Buffer.concat(chunks), req.headers['content-type'] || '');
    if (!bytes || !bytes.length) return json(400, { success: false, status: 400, type: 'not_valid', field: 'audio', message: 'No audio uploaded.' });
    if (bytes.length > MOCK_MAX_PREVIEW) return json(400, { success: false, status: 400, type: 'not_valid', field: 'audio', message: 'The recording is too large.' });
    const type = bytes[0] === 0x1a && bytes[1] === 0x45 ? 'audio/webm' : bytes.subarray(0, 4).toString('latin1') === 'OggS' ? 'audio/ogg'
      : bytes.subarray(4, 8).toString('latin1') === 'ftyp' ? 'audio/mp4' : null;
    if (!type) return json(400, { success: false, status: 400, type: 'not_valid', field: 'audio', message: 'The recording must be a WebM, Ogg, MP4, WAV or MP3 audio file.' });
    previews[id] = { type, bytes, version: String(++previewSerial).padStart(16, '0') };
    return json(200, { success: true, previewAudioUrl: previewUrl(id) });
  });
}

function handleMockPatch(req, res, p, u, signedIn, who) {
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const seo = u.searchParams.get('seoName');
  if (req.method === 'GET' && p === '/api/patch/' && mockPatches[seo]) {
    return json(200, { success: true, result: withForkCount(mockPatches[seo]) });
  }
  const audio = p.match(/^\/api\/patch\/([0-9a-f]{24})\/preview-audio$/);
  if (audio) return handlePreviewAudio(req, res, audio[1], who === 'owner');
  const sub = p.match(/^\/api\/patch\/([0-9a-f]{24})\/(related|fork)$/);
  const subject = sub && Object.values(mockPatches).find(x => x._id === sub[1]);
  if (subject && sub[2] === 'related' && req.method === 'GET') {
    const result = related.rank(subject, Object.values(mockPatches), related.parseLimit(u.searchParams.get('limit')));
    return json(200, { success: true, count: result.length, result });
  }
  if (subject && sub[2] === 'fork' && req.method === 'POST') {
    if (!signedIn) return json(401, { success: false, status: 401, message: 'Access denied (1).' });
    forkSerial++;
    const name = subject.name + (forkSerial === 1 ? ' (fork)' : ` (fork ${forkSerial})`);
    const seoName = name.replace(/[^a-z0-9]+/gi, '_');
    mockPatches[seoName] = mockPatch(('0123456789abcdef0123' + (4096 + forkSerial).toString(16)).slice(0, 24), seoName, {
      name, published: false, tags: subject.tags.slice(), description: subject.description, instructions: subject.instructions,
      forkOf: { _id: subject._id, seoName: subject.seoName, name: subject.name, author: subject.author },
    });
    return json(200, { success: true, message: 'Patch forked.', _id: mockPatches[seoName]._id, seoName, patch: mockPatches[seoName] });
  }
  const id = (p.match(/^\/api\/patch\/([0-9a-f]{24})$/) || [])[1];
  const found = id && Object.values(mockPatches).find(x => x._id === id);
  if (req.method === 'PUT' && found) {
    if (!signedIn) return json(401, { success: false, status: 401, message: 'Access denied (1).' });
    let body = '';
    req.on('data', d => { body += d; });
    return req.on('end', () => {
      let data;
      try { data = JSON.parse(body).patch; } catch (e) { return json(400, { success: false, message: 'Bad JSON.' }); }
      if (!found.published && publishCheck.wantsPublished(data.published)) {
        const error = publishCheck.refusal(data, { hasSysex: found.sysExAvailable });
        if (error) { delete error.public; return json(error.status, Object.assign({ success: false }, error)); }
      }
      Object.assign(found, data, { published: !!data.published && data.published != '0' });
      return json(200, { success: true, message: 'Patch updated.', patch: found, _id: found._id, seoName: found.seoName });
    });
  }
  return null;
}

// The collections API (docs/api.md, "Collections"): enough of it, in memory, for the browser checks.
const collections = [];
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MOCK_PNG = '/api/collections/media/0123456789abcdef.png';
const MOCK_MP3 = '/api/collections/media/0123456789abcdef.mp3';

const compositionLib = require('../api/lib/composition');
const compositions = [];
function handleCompositions(req, res, p, signedIn) {
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!signedIn) return json(401, { success: false, status: 401, message: 'Access denied.' });
  const id = (p.match(/^\/api\/compositions\/([^/]+)$/) || [])[1];
  const buildId = (p.match(/^\/api\/compositions\/([^/]+)\/build$/) || [])[1];
  const present = c => Object.assign({}, c);
  if (buildId) {
    const found = compositions.find(c => c.id === buildId);
    if (!found) return json(404, { success: false, status: 404, message: 'Composition not found.' });
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    return req.on('data', () => {}).on('end', () => {
      const errors = Object.keys(found.boxes).filter(box => found.boxes[box].seoName === 'Synthetic_Rack_Button').map(box => ({
        box, message: `Box "${box}" (patch "${found.boxes[box].name}"): No source code available for this patch.`,
      }));
      if (errors.length) {
        return json(200, { message: 'Compilation failed.', stdout: '', stderr: errors.map(e => e.message).join('\n') + '\n', success: false, status: 200, errors });
      }
      found.built = { patchId: '5a0000000000000000000001', seoName: 'Synthetic_Gain', builtAt: new Date().toISOString() };
      return json(200, { message: 'Compilation succeeded.', stdout: 'OWL2: patch.syx 23255 bytes; RAM 20408 of 147456 bytes\nweb: patch.js 52375 bytes\n', stderr: '', success: true, status: 200, patchId: found.built.patchId, seoName: found.built.seoName });
    });
  }
  const read = cb => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      try { cb(compositionLib.parse(JSON.parse(body || '{}'))); } catch (e) {
        json(e.status || 400, Object.assign({ success: false, status: e.status || 400 }, e.public ? e : { message: 'Bad JSON.' }, { public: undefined }));
      }
    });
  };
  if (!id) {
    if (req.method === 'GET') {
      return json(200, { success: true, result: compositions.map(c => ({ id: c.id, name: c.name, boxCount: c.descriptor.chain.length, createdAt: c.createdAt, updatedAt: c.updatedAt })) });
    }
    if (req.method === 'POST') {
      return read(fields => {
        const now = new Date().toISOString();
        const made = Object.assign({ id: ('c' + (compositions.length + 1)).padEnd(24, '0'), createdAt: now, updatedAt: now }, fields);
        compositions.unshift(made);
        json(201, { success: true, result: present(made) });
      });
    }
  } else {
    const found = compositions.find(c => c.id === id);
    if (!found) return json(404, { success: false, status: 404, message: 'Composition not found.' });
    if (req.method === 'GET') return json(200, { success: true, result: present(found) });
    if (req.method === 'PUT') {
      return read(fields => json(200, { success: true, result: present(Object.assign(found, fields, { updatedAt: new Date().toISOString() })) }));
    }
  }
  res.writeHead(405);
  return res.end();
}

function handleCollections(req, res, p, editor) {
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const media = p.match(/^\/api\/collections\/media(?:\/(.+))?$/);
  if (media && req.method === 'GET') {
    if (media[1] === '0123456789abcdef.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG_1X1); }
    if (media[1] === '0123456789abcdef.mp3') { res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); return res.end(Buffer.alloc(64)); }
    return json(404, { success: false, status: 404, message: 'File not found.' });
  }
  if (req.method !== 'GET' && !editor) return json(401, { success: false, status: 401, message: 'Access denied.' });
  if (media && req.method === 'POST') {
    return req.on('data', () => {}).on('end', () => json(200, { files: [ { name: 'x', path: MOCK_PNG, kind: 'image', type: 'image/png', err: false, msg: 'File uploaded successfully.' } ] }));
  }
  const slug = (p.match(/^\/api\/collections\/([^/]+)$/) || [])[1];
  const read = cb => { let body = ''; req.on('data', d => { body += d; }); req.on('end', () => { try { cb(JSON.parse(body || '{}')); } catch (e) { json(400, { success: false, status: 400, message: 'Bad JSON.' }); } }); };
  const fields = body => ({ title: String(body.title || '').trim(), narrative: String(body.narrative || '') /* kept as sent: the SPA must not render HTML itself */, cover: body.cover || null, published: body.published === true });
  const full = c => Object.assign({}, c, { author: { wordpressId: 7, name: 'Mock Editor' }, patches: [] });
  if (!slug) {
    if (req.method === 'GET') {
      const items = collections.filter(c => c.published || editor).map(c => ({ slug: c.slug, title: c.title, summary: c.narrative.split(/\n\s*\n/)[0].slice(0, 200), cover: c.cover, author: { wordpressId: 7, name: 'Mock Editor' }, published: c.published, patchCount: (c.narrative.match(/^\s*\{\{patch:/gm) || []).length }));
      return json(200, { success: true, count: items.length, result: items });
    }
    if (req.method === 'POST') {
      return read(body => {
        const f = fields(body);
        if (!f.title) return json(400, { success: false, status: 400, field: 'title', message: 'A title is required.' });
        const made = Object.assign({ slug: body.slug || f.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }, f);
        if (collections.some(c => c.slug === made.slug)) return json(400, { success: false, status: 400, field: 'slug', message: 'Slug already taken.' });
        collections.push(made);
        return json(200, { success: true, result: full(made) });
      });
    }
    return json(405, { success: false, message: 'Method not allowed.' });
  }
  const found = collections.find(c => c.slug === slug);
  if (!found || (req.method === 'GET' && !found.published && !editor)) return json(404, { success: false, status: 404, message: 'Collection not found.' });
  if (req.method === 'GET') {
    const names = (found.narrative.match(/^\s*\{\{patch:\s*(.*?)\s*\}\}\s*$/gm) || []).map(l => l.replace(/^\s*\{\{patch:\s*|\s*\}\}\s*$/g, ''));
    const get = path => new Promise(resolve => mock({ method: 'GET', url: path, headers: {} }, { writeHead() {}, setHeader() {}, end: body => resolve(body ? JSON.parse(body) : {}) }));
    return get('/api/patches/').then(list => json(200, { success: true, result: Object.assign(full(found), { patches: names, patchCards: names.map(n => (list.result || []).find(x => x.published && (x.seoName === n || x.name === n))).filter(Boolean) }) }));
  }
  if (req.method === 'PUT') {
    return read(body => {
      const f = fields(body);
      if (!f.title) return json(400, { success: false, status: 400, field: 'title', message: 'A title is required.' });
      Object.assign(found, f);
      return json(200, { success: true, result: full(found) });
    });
  }
  if (req.method === 'DELETE') {
    collections.splice(collections.indexOf(found), 1);
    return json(200, { success: true });
  }
  return json(405, { success: false, message: 'Method not allowed.' });
}

// The on-demand OWL3 build: per patch id, how often its status was asked.
const owl3Jobs = {};
// Device runs, as the API answers them (api/lib/runs.js), in memory.
const mockRuns = [];
const MOCK_COMPILERS = {
  'v24.1': { compiler: 'OwlProgram v24.1', compilerImage: 'ghcr.io/rebeltechnology/owlprogram:v24.1-owl2', compilerCommit: 'a17e253', buildCompiledAt: '2026-01-01T00:00:00.000Z' },
  'v24.2': { compiler: 'OwlProgram v24.2', compilerImage: 'ghcr.io/rebeltechnology/owlprogram:v24.2-owl2', compilerCommit: 'b27e253', buildCompiledAt: '2026-02-01T00:00:00.000Z' },
};
function handleRuns(req, res, p, signedIn) {
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method === 'POST' && p === '/api/runs') {
    if (!signedIn) return json(401, { success: false, status: 401, message: 'Access denied.' });
    let body = '';
    req.on('data', d => { body += d; });
    return req.on('end', () => {
      let data;
      try { data = JSON.parse(body); } catch (e) { return json(400, { success: false, message: 'Bad JSON.' }); }
      if (data.result !== 'works' && data.result !== 'fails') return json(400, { success: false, message: 'The result must be "works" or "fails".' });
      const run = Object.assign({}, data, MOCK_COMPILERS[data.mockCompiler] || MOCK_COMPILERS['v24.1'], { at: new Date().toISOString() });
      delete run.mockCompiler;
      mockRuns.push(run);
      return json(201, { success: true, result: run });
    });
  }
  const m = req.method === 'GET' && p.match(/^\/api\/runs\/([0-9a-f]{24})$/);
  if (!m) return false;
  const mine = mockRuns.filter(r => r.patchId === m[1]);
  const latest = new Map();
  mine.forEach(r => latest.set(r.device + '|' + r.compiler, r));
  const works = new Map();
  mine.filter(r => r.result === 'works').forEach(r => { const k = r.device; works.set(k, (works.get(k) || new Map()).set(r.compiler, r)); });
  const changes = [];
  works.forEach(byCompiler => {
    const ordered = [...byCompiler.values()].sort((a, b) => a.buildCompiledAt < b.buildCompiledAt ? -1 : 1);
    const from = ordered[ordered.length - 2];
    const to = ordered[ordered.length - 1];
    if (from && to && to.cpu - from.cpu >= 5) changes.push({ device: to.device, platform: to.platform, from, to, cpuDelta: to.cpu - from.cpu, memDelta: null, rose: true });
  });
  return json(200, { success: true, result: { runs: [...latest.values()].reverse(), changes } });
}

const buildRequests = [];
const MOCK_SYSEX = Buffer.from([0xF0, 0x7D, 0x7F, 0x01, 0x02, 0xF7]);

function handleBuilds(req, res, u, signedIn) {
  const json = (status, body, headers) => { res.writeHead(status, Object.assign({ 'Content-Type': 'application/json' }, headers)); res.end(JSON.stringify(body)); };
  const p = u.pathname;
  if (p === '/api/_mock/builds') return json(200, buildRequests);
  const m = p.match(/^\/api\/builds\/([^/]+)(\/status)?$/);
  if (!m) return false;
  const id = decodeURIComponent(m[1]);
  if (String(u.searchParams.get('platform') || 'OWL2').toUpperCase() !== 'OWL3') {
    // An OWL2 build of a mock patch that says it has one (Publish_Ready, for Load in test/smoke-runs.sh): the same
    // small file. Fixture patches' builds are served as before.
    const own = !m[2] && Object.values(mockPatches).find(x => x._id === id && x.sysExAvailable);
    if (!own) return false;
    buildRequests.push(req.method + ' ' + req.url);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Build-Platform': 'OWL2', 'Content-Length': MOCK_SYSEX.length });
    return res.end(MOCK_SYSEX);
  }
  buildRequests.push(req.method + ' ' + req.url);
  const job = owl3Jobs[id];
  if (m[2]) {
    if (!job) return json(200, { platform: 'OWL3', state: 'none' });
    job.polls++;
    if (job.polls >= 2) job.ready = true;
    return json(200, { platform: 'OWL3', state: job.ready ? 'ready' : 'compiling', attempts: 1 }, { 'Retry-After': '1' });
  }
  if (job && job.ready) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Build-Platform': 'OWL3', 'Content-Length': MOCK_SYSEX.length });
    return res.end(MOCK_SYSEX);
  }
  if (!signedIn) return json(404, { success: false, status: 404, message: 'Build file not available for this patch (in sysex format, OWL3).' });
  if (!job) owl3Jobs[id] = { polls: 0, ready: false };
  return json(202, { success: true, status: 202, message: 'The OWL3 build is queued.', build: { platform: 'OWL3', state: 'queued', attempts: 0 } }, { 'Retry-After': '1' });
}

// The single-patch response with a build record, and a failed compile for the signed-in user (the author).
function withBuilds(req, res, signedIn, who) {
  let status = 200;
  let headers = {};
  mock(req, {
    writeHead(s, h) { status = s; headers = h || {}; },
    setHeader() {},
    end(body) {
      let out = body;
      try {
        const json = JSON.parse(body);
        if (json.result && !Array.isArray(json.result) && json.result.jsAvailable) {
          // for the record-a-clip smoke: the web patch is the owner's, with the clip kept so far
          if (who === 'owner') json.result.author = { wordpressId: 7, name: 'Mock User' };
          json.result.previewAudioUrl = previewUrl(json.result._id);
          out = JSON.stringify(json);
          delete headers['Content-Length'];
        }
        if (json.result && !Array.isArray(json.result) && json.result.sysExAvailable) {
          json.result.builds = json.result.builds || { OWL2: { compiledAt: '2026-01-01T00:00:00.000Z', compiler: 'OwlProgram v24.1', compilerImage: 'ghcr.io/rebeltechnology/owlprogram:v24.1-owl2' } };
          if (signedIn) json.result.buildFailures = { OWL2: { failedAt: '2026-01-02T00:00:00.000Z', compiler: 'OwlProgram v24.1', log: 'Source/Gain.hpp:12:3: error: expected ; before }' } };
          out = JSON.stringify(json);
          delete headers['Content-Length'];
        }
      } catch (e) { /* not JSON: pass it on */ }
      res.writeHead(status, headers);
      res.end(req.method === 'HEAD' ? undefined : out);
    }
  });
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  // The current user: no OIDC provider here, so always "not logged in".
  const editor = /(^|;\s*)mock_user=editor(;|$)/.test(req.headers.cookie || '');
  const who = ((req.headers.cookie || '').match(/(^|;\s*)mock_user=(owner|other)(;|$)/) || [])[2] || null;
  const signedIn = editor || !!who || /(^|;\s*)mock_user=1(;|$)/.test(req.headers.cookie || '');
  if (p === '/api/me') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(signedIn
      ? { loggedIn: true, id: 'u1', wpUserId: who === 'other' ? 8 : 7, displayName: editor ? 'Mock Editor' : who === 'other' ? 'Other User' : 'Mock User', isAdmin: false, isEditor: editor }
      : { loggedIn: false }));
  }
  if ((p === '/api/patch/' || p.startsWith('/api/patch/')) && handleMockPatch(req, res, p, u, signedIn, who) !== null) {
    return;
  }
  if (p === '/api/compositions' || p.startsWith('/api/compositions/')) {
    return handleCompositions(req, res, p, signedIn);
  }
  if (p === '/api/collections' || p.startsWith('/api/collections/')) {
    return handleCollections(req, res, p, editor);
  }
  if ((p === '/api/runs' || p.startsWith('/api/runs/')) && handleRuns(req, res, p, signedIn) !== false) return;
  if (req.method === 'GET' && (p.startsWith('/api/builds/') || p === '/api/_mock/builds') && handleBuilds(req, res, u, signedIn) !== false) return;
  if (req.method === 'GET' && p === '/api/patch/' && u.searchParams.get('seoName')) return withBuilds(req, res, signedIn, who);
  // The user's devices, for the signed-in mock user only.
  const device = p.match(/^\/api\/me\/devices(?:\/([^/]+))?$/);
  if (device) {
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!signedIn) return json(401, { success: false, status: 401, message: 'Access denied.' });
    if (req.method === 'GET' && !device[1]) {
      return json(200, { success: true, result: devices });
    }
    if (req.method === 'POST' && !device[1]) {
      let body = '';
      req.on('data', d => { body += d; });
      return req.on('end', () => {
        let data;
        try { data = JSON.parse(body); } catch (e) { return json(400, { success: false, message: 'Bad JSON.' }); }
        const found = devices.find(d => d.name === data.name);
        const now = new Date().toISOString();
        if (found) return json(200, { success: true, result: Object.assign(found, data, { lastConnectedAt: now }) });
        const created = Object.assign({ id: 'dev' + (devices.length + 1), key: 'port:' + data.name, createdAt: now, lastConnectedAt: now }, data);
        devices.unshift(created);
        return json(201, { success: true, result: created });
      });
    }
    if (req.method === 'DELETE' && device[1]) {
      const i = devices.findIndex(d => d.id === device[1]);
      if (i < 0) return json(404, { success: false, message: 'Device not found.' });
      devices.splice(i, 1);
      return json(200, { success: true });
    }
    res.writeHead(405);
    return res.end();
  }
  // Session end: a 204 stub. POST only, like the real endpoint.
  if (p === '/api/logout') {
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' });
      return res.end();
    }
    res.writeHead(204);
    return res.end();
  }
  // The OIDC chooser targets. Not exercised in the headless smoke; answer 204 so a stray
  // navigation does not 404 (a real login redirects to the provider).
  if (p === '/api/login' || p === '/api/login/callback') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  if (p === '/api' || p.startsWith('/api/') || p.startsWith('/wp-content/uploads/patch-files/')) {
    return mock(req, res);
  }
  let rel;
  try { rel = decodeURIComponent(p.replace(/^\//, '')); } catch (e) { rel = ''; }
  const file = path.resolve(dist, rel);
  if (rel && file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    return sendFile(res, file, req.method === 'HEAD');
  }
  // A missing asset is a 404; any other path is one of the SPA's routes (served at /).
  if (/^(assets|site|audio)\//.test(rel) || path.extname(rel) && !/\.html?$/.test(rel)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found: ' + p);
  }
  return sendFile(res, path.join(dist, 'index.html'), req.method === 'HEAD');
});

server.listen(port, '127.0.0.1', () => {
  const actual = server.address().port;
  if (portFile) fs.writeFileSync(portFile, String(actual) + '\n');
  console.log(`spa server (${mock.set} fixtures) on http://127.0.0.1:${actual}${BASE}`);
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
