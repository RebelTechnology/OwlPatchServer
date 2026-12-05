# OWL patch library SPA

React 18, react-router 6 and Redux, built with Vite. Served under `/patch-library/` for now (`base` in
`vite.config.js`); the router and `base` move to `/`.

```
npm ci            # install
npm run dev       # dev server on http://127.0.0.1:5173/patch-library/
npm run build     # production build in dist/
npm run preview   # serve dist/ on http://127.0.0.1:4173/patch-library/
npm test          # unit tests (Vitest)
```

## Pd editor

`/patch/:patchSeoName/editor` (`src/pdEditor/`) is the Pd editor, a lazy chunk, for `pd`, `heavy` and `pdlang` patches. The
editor packages are the tarballs in `vendor/pd-editor/` (see its README; never edit them by hand). Signed-out users get it
read-only, Compile is for `pdlang` patches and signed-in users (through the API's `/api/compile/`), and device builds stay on
the patch page.

The patch page's Source tab shows the same editor (`PdEditorPanel`, shared with the route page, its own lazy chunk) for
every `.pd` file the API stores for a `pd`, `heavy` or `pdlang` patch (`src/pdEditor/sourceTab.js` decides each file
tab's view): one editor for the patch's whole Pd set, the tab's file shown in it (the main file, or an abstraction
opened on top), kept mounted across file and page tabs so unsaved edits stay, with a link to the full-page route. A
`.pd` file the editor does not open (a GitHub or old upload URL) keeps the read-only pd-fileutils drawing; other files
keep the code view. The editor's Save and Compile use the site's compact `patchcode-toolbar` / `btn-large` buttons in
one row with the read-only or status note.

## Dev and preview servers

`/api` is proxied to the live API (`https://www.rebeltech.org/api`, override with `OWL_API_TARGET`), read only:
`devServer.js` answers anything but GET and HEAD with `405` before it reaches the proxy, and the proxy drops
`Cookie` and `Authorization` headers.

`/wp-admin/admin-ajax.php?action=owl-get-current-user-info` is answered locally as "not logged in" until the
WordPress coupling is removed.

## Site look

`index.html` reproduces the rebeltech.org header, footer and styles from the copies in `public/site/` (the
Shopkeeper theme CSS, fonts and images), so the page has no runtime dependency on rebeltech.org except the API.
`public/audio/` holds the web audio preview samples.
