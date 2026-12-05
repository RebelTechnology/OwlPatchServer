// The rack's stylesheets (the vendored style.css, tables.css and rack.css, owl-gen-patches web/) are a whole
// page's: variables on :root, rules for body, header, main, button, select, .note, .button... Put on the site
// as they are, they would restyle the patch library. So the Rack page puts them inside a CSS @scope of its own
// element (D203): :root and body become the scope's root, and every other rule matches only inside it.

/** `css` with its :root and body selectors on `scope`'s root, wrapped in `@scope (scope) { ... }`. */
export function scopeCss(css, scope) {
  // a selector :root or body (alone, or in a list, or followed by a combinator) -> :scope; not inside a word
  // (tbody, .body) and not a property or value (a selector is followed by "{", "," or whitespace before one)
  const rooted = css.replace(/(^|[\s,}>~+])(?::root|body)(?=\s*[{,\s>~+.:[])/g, '$1:scope');
  return `@scope (${scope}) {\n${rooted}\n}\n`;
}
