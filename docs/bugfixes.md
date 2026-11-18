# Bug fixes

Every bug fix made while moving the patch library, with what was wrong and the commit.

- `lib/owlCmd.js` imported a named export (`availableParameterIds`) that does not exist and never used it;
  `lib/index.js` re-exported a default that `owlCmd.js` does not have. Babel let both through as `undefined`.
  Fixed in "Replace webpack 1, Babel 6 and karma with Vite".
- `SearchInput.spec.js` used an undefined `SET_PATCHLIST_SEARCH_TERM`; fixed in "Port the unit tests to Vitest,
  add tests for the dev proxy".
- `GET /patches?author.wordpressId=7` never matched anything: the filter value is a query-string (so a string), but
  the author's `wordpressId` is stored as a number. It is the filter a "My patches" link needs. Fixed in "Make the
  author.wordpressId filter of GET /patches match numbers".
