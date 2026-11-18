# OWL patch library SPA

React 15, react-router 2 and Redux, built with Vite. Served under `/patch-library/` for now (`base` in
`vite.config.js`); the router and `base` move to `/` in PH2.

```
npm ci            # install
npm run dev       # dev server on http://127.0.0.1:5173/patch-library/
npm run build     # production build in dist/
npm run preview   # serve dist/ on http://127.0.0.1:4173/patch-library/
npm test          # unit tests (Vitest)
```

## Dev and preview servers

`/api` is proxied to the live API (`https://www.rebeltech.org/api`, override with `OWL_API_TARGET`), read only:
`devServer.js` answers anything but GET and HEAD with `405` before it reaches the proxy, and the proxy drops
`Cookie` and `Authorization` headers.

`/wp-admin/admin-ajax.php?action=owl-get-current-user-info` is answered locally as "not logged in" until the
WordPress coupling is removed (PH2).

## Site look

`index.html` reproduces the rebeltech.org header, footer and styles from the copies in `public/site/` (the
Shopkeeper theme CSS, fonts and images), so the page has no runtime dependency on rebeltech.org except the API.
`public/audio/` holds the web audio preview samples.
