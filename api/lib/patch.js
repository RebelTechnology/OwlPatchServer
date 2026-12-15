'use strict';

const patchFieldValidators = require('./patch-field-validators');
const { DEFAULT_PARAMETERS } = require('./publish-check');

/**
 * Patch validation error.
 */
class PatchValidationError extends Error {

  /**
   * Class constructor.
   *
   * @param {string} message
   */
  constructor(field, message = 'Illegal patch.') {
    super(message);
    this.field = field;
    this.type = 'field_required';
    this.public = true;
  }
}

/**
 * Patch model.
 */
class Patch {

  /**
   * Patch validator.
   *
   * @throws {PatchValidationError}
   */
  validate() {
    for (let field in patchFieldValidators) {

      if (typeof this[field] === 'undefined') {

        // Check for required fields
        if (patchFieldValidators[field].required === true) {
          throw new PatchValidationError(field, `Field '${field}' is required.`);
        }

        // instructions and description are required if patch is published
        if (this.published && (field === 'instructions' || field === 'description')) {
          throw new PatchValidationError(field, `Field '${field}' is required.`);
        }
      } else {

        // Validate single fields
        patchFieldValidators[field].validate(this[field]);
        if (patchFieldValidators[field].sanitize) {
          // if a sanitization function exist, call it and then revalidate
          // just in case...
          this[field] = patchFieldValidators[field].sanitize(this[field]);
          patchFieldValidators[field].validate(this[field]);
        }
      }
    }
  }

  /**
   * Patch sanitizer.
   */
  sanitize() {

    // Default values:
    if (!this.inputs) {
      this.inputs = 0;
    }
    if (!this.outputs) {
      this.outputs = 0;
    }
    if (!this.parameters) {
      // set default parameters
      this.parameters = DEFAULT_PARAMETERS.map(parameter => Object.assign({}, parameter));
    }
    if (!this.compilationType) {
      this.compilationType = 'cpp';
    }
    this.published = this.published ? true : false;
    if (!this.github) {
      this.github = [];
    }
    if (!this.downloadCount) {
      this.downloadCount = 0;
    }
    if (!this.starList) {
      this.starList = [];
    }
    if (typeof this.githubUrl === 'string' && !this.githubUrl.trim()) {
      delete this.githubUrl; // no link
    }
    if (typeof this.originalAuthor === 'string' && !this.originalAuthor.trim()) {
      delete this.originalAuthor; // none
    }
    // The below fields should all be generated somewhere else:
    // - seoName
    // - creationTimeUtc

    if (this.author && this.author.wordpressId && this.author.name) {
      delete this.author.name;
    }

    // Delete unrecognized fields
    var keys = Object.keys(patchFieldValidators);
    for (let key in this) {
      if (keys.indexOf(key) === -1) {
        delete this[key];
      }
    }
  }

  /**
   * Random patch name generator.
   */
  generateRandomName() {
    if (!this.name) {
      const randomId = () => (Math.random() * 0xFFFF<<0).toString(16);
      this.name = 'untitled-' + randomId() + randomId() + randomId();
    }
  }

  /**
   * SEO name generator.
   */
  generateSeoName() {
    patchFieldValidators.name.validate(this.name); // a name that is not a string cannot be turned into a seoName
    this.seoName = this.name.replace(/[^a-z0-9]+/gi, '_');
  }
}

module.exports = Patch;
