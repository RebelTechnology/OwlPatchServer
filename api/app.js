'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const logger = require('morgan');
const cookieParser = require('cookie-parser');

const config = require('./lib/config');

// Connect to database
const UserModel = require('./models/user');
const DeviceModel = require('./models/device');
const SessionStore = require('./models/session');
const BuildModel = require('./models/build');
const CollectionModel = require('./models/collection');
const CompositionModel = require('./models/composition');
const CounterModel = require('./models/counter');
const RunModel = require('./models/run');
const patchFiles = require('./lib/patch-files');
const monk = require('monk');
const db = monk(config.mongo.connectionString);
db.then(() => process.stdout.write('Connected correctly to MongoDB.\n'))
  .then(() => Promise.resolve()
    .then(() => Promise.all([ UserModel.ensureIndexes(db), CollectionModel.ensureIndexes(db), CompositionModel.ensureIndexes(db), SessionStore.ensureIndexes(db), BuildModel.ensureIndexes(db), DeviceModel.ensureIndexes(db), CounterModel.ensureIndexes(db), RunModel.ensureIndexes(db) ]))
    .catch(err => process.stderr.write(`Could not create the indexes: ${err}\n`)))
  .catch(err => {
    process.stderr.write(err + '\n');
    process.stderr.write('Could not connect to MongoDB.\n');
    process.exit(1);
  });

// Load middleware
const { loadSession, requireRequestedWith } = require('./middleware/session');

// Load routes
const patches = require('./routes/patches');
const patch = require('./routes/patch');
const authors = require('./routes/authors');
const tags = require('./routes/tags');
const builds = require('./routes/builds');
const authRoutes = require('./routes/auth');
const uploads = require('./routes/uploads');
const compile = require('./routes/compile');
const users = require('./routes/users');
const devices = require('./routes/devices');
const collections = require('./routes/collections');
const compositions = require('./routes/compositions');
const runs = require('./routes/runs');
const stats = require('./routes/stats');

const app = express();

// Express 5 defaults to the `simple` query parser; 4 used `extended` (qs), and GET /patches passes req.query on.
app.set('query parser', 'extended');

// Middleware
app.use(cors({ exposedHeaders: [ 'X-Build-Platform', 'X-Build-Compiler', 'X-Build-Compiler-Image', 'X-Build-Compiled-At' ] }));
app.use(require('./lib/activity').middleware); // for the background builds: has anyone used the site lately?

app.use(logger('short'));
app.use(requireRequestedWith); // CSRF guard: POST, PUT and DELETE need X-Requested-With

const withDb = (req, res, next) => { // Make our db accessible to our router
  req.db = db;
  next();
};

// The pdlang compile proxy reads its body itself, raw and only after the session check, so it comes before the
// body parsers, with the cookie and session middleware it needs (routes/compile.js).
app.use('/compile', cookieParser(), withDb, loadSession, compile);
// PUT /patch/:id/files/:name takes the file's bytes as the body, whatever the content type, up to the upload limit.
// Before the JSON parser, so a file sent as application/json stays bytes. The name may be `/`-separated
// (lib/voice.pd), so the route is the catch-all of routes/patch.js.
app.put('/patch/:id/files/*name', express.raw({ type: () => true, limit: config.uploads.maxFileBytes }), (err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, status: 413, message: 'File is too large.' });
  }
  next(err);
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => { // Express 5 leaves req.body undefined when there is no body; routes read req.body.x
  if (req.body === undefined) {
    req.body = {};
  }
  next();
});
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.use(withDb);

app.use(loadSession); // the signed-in user, from the session cookie

// Routes
app.use('/patches', patches);
app.use('/patch', patch);
app.use('/tags', tags);
app.use('/authors', authors);
app.use('/builds', builds);
app.use('/uploads', uploads);
app.use('/users', users);
app.use('/collections', collections);
if (config.composition.enabled) {
  app.use('/compositions', compositions);
}
app.use('/me/devices', devices);
app.use('/runs', runs);
app.use('/stats', stats);
app.use('/', authRoutes); // /login, /login/callback, /logout, /me

// catch 404 and forward to error handler
app.use((req, res, next) => {
  const err = new Error('Not Found');
  err.status = 404;
  next(err);
});

// error handlers

// development error handler
// will print stacktrace
if (app.get('env') === 'development') {
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }
    res.status(err.status || 500).json({
      message: err.message,
      error: err
    });
  });
}

// production error handler
// no stacktraces leaked to user
app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  res.status(err.status || 500).json({
    message: err.message || 'An unexpected server error occurred',
    error: {}
  });
});

patchFiles.purgeStaleTmp();
setInterval(() => patchFiles.purgeStaleTmp(), 3600 * 1000).unref();

if (config.buildQueue.background.enabled) {
  require('./lib/background-builds').createBackground({ db }).start();
  process.stdout.write('Background OWL3 builds are on.\n');
}
setInterval(() => require('./lib/build-queue').sweep(), 600 * 1000).unref();

process.stdout.write('API started.\n');
process.on('SIGTERM', () => {
  process.stdout.write('Ooops... Got SIGINT\'d. Bye!\n');
  process.exit();
});

module.exports = app;
