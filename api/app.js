'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const logger = require('morgan');
const cookieParser = require('cookie-parser');
const bodyParser = require('body-parser');

const config = require('./lib/config');

// Connect to database
const UserModel = require('./models/user');
const SessionStore = require('./models/session');
const patchFiles = require('./lib/patch-files');
const monk = require('monk');
const db = monk(config.mongo.connectionString);
db.then(() => process.stdout.write('Connected correctly to MongoDB.\n'))
  .then(() => Promise.resolve()
    .then(() => Promise.all([ UserModel.ensureIndexes(db), SessionStore.ensureIndexes(db) ]))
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

const app = express();

// Middleware
app.use(cors());

app.use(logger('short'));
app.use(requireRequestedWith); // CSRF guard: POST, PUT and DELETE need X-Requested-With
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.use((req, res, next) => { // Make our db accessible to our router
  req.db = db;
  next();
});

app.use(loadSession); // the signed-in user, from the session cookie

// Routes
app.use('/patches', patches);
app.use('/patch', patch);
app.use('/tags', tags);
app.use('/authors', authors);
app.use('/builds', builds);
app.use('/uploads', uploads);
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

process.stdout.write('API started.\n');
process.on('SIGTERM', () => {
  process.stdout.write('Ooops... Got SIGINT\'d. Bye!\n');
  process.exit();
});

module.exports = app;
