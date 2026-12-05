// The Rack page's search (owl-gen-patches docs/rack-library.md section 9): the store's patch list filtered as
// the library's search (PatchListPage/selectors.js getPatchesBySearchTerm: name, description, author, tags,
// case-insensitive), over the published patches and the signed-in user's own.

const contains = (s, term) => typeof s === 'string' && s.toLowerCase().indexOf(term) > -1;

/** Whether `patch` is the signed-in user's (as selectors.js getPatchesByCurrentUser decides). */
export function isOwn(patch, user) {
  if (!user || !user.loggedIn || !patch.author) return false;
  return (!!user.display_name && patch.author.name === user.display_name)
    || (user.ID !== undefined && patch.author.wordpressId === user.ID);
}

/** The patches matching `term` (none for an empty term), sorted by name. */
export function searchPatches(patches, term, user) {
  const t = (term || '').trim().toLowerCase();
  if (!t) return [];
  return (patches || [])
    .filter((p) => p && (p.published || isOwn(p, user)))
    .filter((p) => [p.name, p.description, p.author && p.author.name].concat(p.tags || []).some((s) => contains(s, t)))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
