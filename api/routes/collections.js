'use strict';

const router = require('express').Router();

const config = require('../lib/config');
const errorResponse = require('../lib/error-response');
const patchFiles = require('../lib/patch-files');
const collections = require('../lib/collections');
const media = require('../lib/collection-media');
const policy = require('../lib/policy');
const CollectionModel = require('../models/collection');
const PatchModel = require('../models/patch');
const UserModel = require('../models/user');

const MAX_MEDIA_FILES = 10;

/** 401 for anonymous, 401 for a signed-in user who is neither an administrator nor an editor. */
const requireEditor = (req, res, next) => {
  if (!res.locals.authenticated) {
    return errorResponse({ public: true, status: 401, message: 'Access denied.' }, res);
  }
  if (!policy.canEditCollections(res.locals.userInfo)) {
    return errorResponse({ public: true, status: 401, message: 'You are not authorized to edit collections.' }, res);
  }
  return next();
};

const sees = res => policy.canEditCollections(res.locals.authenticated ? res.locals.userInfo : null);

/** Deletes the media files in `names` that no remaining collection refers to. */
const dropMedia = (names, model) => (new Set(names).size
  ? model.list(true).then(docs => media.removeUnused(names, docs))
  : Promise.resolve([]));

/** The collection as the API shows it, with the author's name. */
const present = (doc, names) => {
  const wordpressId = doc.author && doc.author.wordpressId;
  return {
    slug: doc.slug,
    title: doc.title,
    narrative: doc.narrative,
    cover: doc.cover || null,
    patches: doc.patches || [],
    author: { wordpressId, name: names.get(wordpressId) || null },
    published: !!doc.published,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

const authorNames = (db, docs) => {
  const ids = [ ...new Set(docs.map(doc => doc.author && doc.author.wordpressId).filter(Boolean)) ];
  return new UserModel(db).getByWpUserIds(ids)
    .then(users => new Map([ ...users ].map(([ id, user ]) => [ id, user.displayName ])));
};

/** An excerpt of the narrative for the list: its first paragraph of plain-ish text. */
const summaryOf = narrative => {
  const first = narrative.split(/\n\s*\n/).map(part => part.trim()).find(part => part && !/^(\{\{|#|!\[|```|~~~)/.test(part)) || '';
  return first.replace(/[*_`>#\[\]]|\(.*?\)/g, '').replace(/\s+/g, ' ').slice(0, 200);
};

/**
 * The published collections, newest first; administrators and editors also get the unpublished ones.
 *
 * GET /collections   200 { success, count, result: [{ slug, title, summary, cover, author, published, patchCount, createdAt, updatedAt }] }
 */
router.get('/', (req, res) => {
  const model = new CollectionModel(req.db);
  return model.list(sees(res))
    .then(docs => authorNames(req.db, docs).then(names => docs.map(doc => {
      const { narrative, patches, ...rest } = present(doc, names); // eslint-disable-line no-unused-vars
      return { ...rest, summary: summaryOf(doc.narrative || ''), patchCount: patches.length };
    })))
    .then(result => res.status(200).json({ success: true, count: result.length, result }))
    .catch(error => errorResponse(error, res));
});

/**
 * Uploads images and audio for collections: administrators and editors. multipart/form-data, parts named `files`.
 *
 * POST /collections/media   200 { files: [{ name, path, kind, type, err, msg }] }
 */
router.post('/media', requireEditor, (req, res) => {
  patchFiles.parseMultipart(req, { maxFileBytes: config.uploads.maxCollectionAudioBytes, maxFiles: MAX_MEDIA_FILES })
    .then(upload => {
      if (!upload.files.length) {
        throw { public: true, status: 400, message: 'No files uploaded.' };
      }
      const files = upload.files.map(file => {
        let stored;
        try {
          stored = media.store(file);
        } catch (e) {
          process.stderr.write(`collection media: could not store a file: ${e.message}\n`);
          stored = { err: true, msg: 'Error while uploading file.' };
        }
        return stored.err
          ? { name: patchFiles.sanitizeName(file.originalName) || String(file.originalName), err: true, msg: stored.msg }
          : { ...stored, err: false, msg: 'File uploaded successfully.' };
      });
      return res.status(200).json({ files });
    })
    .catch(error => errorResponse(error, res));
});

/**
 * The stored media files that no collection refers to (administrators only), for cleaning up by hand.
 *
 * GET /collections/media   200 { success, count, result: [name] }
 */
router.get('/media', (req, res) => {
  if (!res.locals.authenticated) {
    return errorResponse({ public: true, status: 401, message: 'Access denied.' }, res);
  }
  if (!res.locals.userInfo.isAdmin) {
    return errorResponse({ public: true, status: 401, message: 'You are not authorized to list media.' }, res);
  }
  return new CollectionModel(req.db).list(true)
    .then(docs => media.unreferenced(docs))
    .then(result => res.status(200).json({ success: true, count: result.length, result }))
    .catch(error => errorResponse(error, res));
});

/**
 * An uploaded image or audio file, with the type found from its bytes; never HTML.
 *
 * GET /collections/media/:name
 */
router.get('/media/:name', (req, res) => {
  const file = media.filePath(req.params.name);
  if (!file) {
    return errorResponse({ public: true, status: 404, message: 'File not found.' }, res);
  }
  res.set({
    'Content-Type': file.type,
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'public, max-age=300',
  });
  return res.sendFile(file.name, { root: file.root, dotfiles: 'deny', headers: {}, cacheControl: false }, error => {
    if (error && !res.headersSent) {
      res.removeHeader('Content-Disposition');
      errorResponse({ public: true, status: 404, message: 'File not found.' }, res);
    }
  });
});

/**
 * One collection, with a card (the list fields of the patch) for each embedded patch that exists and is
 * published. An unpublished collection is `404` except for administrators and editors.
 *
 * GET /collections/:slug   200 { success, result: { ...collection, patchCards: [patch] } }
 */
router.get('/:slug', (req, res) => {
  const model = new CollectionModel(req.db);
  return model.getBySlug(req.params.slug)
    .then(doc => {
      if (!doc || (!doc.published && !sees(res))) {
        throw { public: true, status: 404, message: 'Collection not found.' };
      }
      const names = doc.patches || [];
      const cards = names.length
        ? new PatchModel(req.db).find({}, { $and: [ { published: true }, { $or: [ { seoName: { $in: names } }, { name: { $in: names } } ] } ] })
        : Promise.resolve([]);
      return Promise.all([ cards, authorNames(req.db, [ doc ]) ]).then(([ patches, collectionNames ]) =>
        authorNames(req.db, patches).then(patchNames => {
          patches.forEach(patch => {
            const id = patch.author && patch.author.wordpressId;
            if (id && patchNames.get(id)) {
              patch.author.name = patchNames.get(id);
            }
          });
          const patchCards = names.map(name => patches.find(patch => patch.seoName === name) || patches.find(patch => patch.name === name)).filter(Boolean);
          return res.status(200).json({ success: true, result: { ...present(doc, collectionNames), patchCards } });
        }));
    })
    .catch(error => errorResponse(error, res));
});

/**
 * Creates a collection: administrators and editors. The author is the caller.
 *
 * POST /collections   { title, narrative?, cover?, published?, slug? }   200 { success, result }
 */
router.post('/', requireEditor, (req, res) => {
  const model = new CollectionModel(req.db);
  const user = res.locals.userInfo;
  return Promise.resolve()
    .then(() => {
      const fields = collections.clean(req.body, true);
      const now = new Date();
      return model.insert({ ...fields, author: { wordpressId: user.wpUserId }, createdAt: now, updatedAt: now });
    })
    .then(doc => res.status(200).json({ success: true, result: present(doc, new Map([ [ user.wpUserId, user.displayName ] ])) }))
    .catch(error => errorResponse(error, res));
});

/**
 * Replaces the editable fields of a collection (the slug and the author stay): administrators and editors.
 *
 * PUT /collections/:slug   { title, narrative?, cover?, published? }   200 { success, result }
 */
router.put('/:slug', requireEditor, (req, res) => {
  const model = new CollectionModel(req.db);
  return model.getBySlug(req.params.slug)
    .then(doc => {
      if (!doc) {
        throw { public: true, status: 404, message: 'Collection not found.' };
      }
      const fields = collections.clean(req.body, false);
      return model.update(doc.slug, { ...fields, updatedAt: new Date() })
        .then(() => model.getBySlug(doc.slug))
        .then(updated => {
          const kept = collections.mediaOf(updated);
          return dropMedia([ ...collections.mediaOf(doc) ].filter(name => !kept.has(name)), model)
            .then(() => updated);
        });
    })
    .then(doc => authorNames(req.db, [ doc ]).then(names => res.status(200).json({ success: true, result: present(doc, names) })))
    .catch(error => errorResponse(error, res));
});

/**
 * Deletes a collection: administrators and editors. Media files only it referred to are deleted too.
 *
 * DELETE /collections/:slug   200 { success }
 */
router.delete('/:slug', requireEditor, (req, res) => {
  const model = new CollectionModel(req.db);
  return model.getBySlug(req.params.slug)
    .then(doc => {
      if (!doc) {
        throw { public: true, status: 404, message: 'Collection not found.' };
      }
      return model.remove(doc.slug).then(() => dropMedia(collections.mediaOf(doc), model));
    })
    .then(() => res.status(200).json({ success: true, message: 'Collection deleted.' }))
    .catch(error => errorResponse(error, res));
});

module.exports = router;
