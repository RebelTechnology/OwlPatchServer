// Imperative navigation for code that runs outside React components (the thunk actions, which
// redirect after create/update/delete and on a 404). react-router 6 has no standalone history
// object; a data router (createBrowserRouter) exposes router.navigate instead. index.js creates
// the router and registers it here with setRouter; this module keeps the small `.push(path)` /
// `.replace(path)` surface the actions already use, so they did not have to change.
//
// A query string and a hash in the path (e.g. '/patch/foo?a=1#Code') are split out and passed through as
// location.search and location.hash,
// the way the old history did, because the patch page reads location.hash to pick the active tab.
let router = null;

export function setRouter(r) {
  router = r;
}

function toLocation(path) {
  const hashAt = path.indexOf('#');
  const hash = hashAt === -1 ? '' : path.slice(hashAt);
  const rest = hashAt === -1 ? path : path.slice(0, hashAt);
  const searchAt = rest.indexOf('?');
  if (searchAt === -1 && !hash) return path;
  return {
    pathname: searchAt === -1 ? rest : rest.slice(0, searchAt),
    search: searchAt === -1 ? '' : rest.slice(searchAt),
    hash
  };
}

const customHistory = {
  push(path) {
    if (router) router.navigate(toLocation(path));
  },
  replace(path) {
    if (router) router.navigate(toLocation(path), { replace: true });
  },
};

export default customHistory;
