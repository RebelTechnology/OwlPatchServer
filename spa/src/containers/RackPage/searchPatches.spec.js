// The Rack page's search and the scoping of the rack's styles (D203).
import { describe, expect, it } from 'vitest';
import { searchPatches, isOwn } from './searchPatches';
import { scopeCss } from './scopeCss';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const list = [
  { _id: '1', name: 'Echo', published: true, author: { name: 'Ann' }, tags: ['Delay'], description: 'repeats' },
  { _id: '2', name: 'Bass Drum', published: true, author: { name: 'Bo', wordpressId: 7 }, tags: ['Drums'] },
  { _id: '3', name: 'Secret Echo', published: false, author: { name: 'Bo', wordpressId: 7 }, tags: [] },
];

describe('searchPatches', () => {
  it('matches name, description, author and tags, case-insensitive, sorted by name', () => {
    expect(searchPatches(list, 'ECHO').map((p) => p._id)).toEqual(['1']);
    expect(searchPatches(list, 'drum').map((p) => p._id)).toEqual(['2']);
    expect(searchPatches(list, 'repeat').map((p) => p._id)).toEqual(['1']);
    expect(searchPatches(list, 'bo').map((p) => p._id)).toEqual(['2']);
    expect(searchPatches(list, '  ')).toEqual([]);
  });

  it('adds the signed-in user\'s own unpublished patches', () => {
    const bo = { loggedIn: true, display_name: 'Bo', ID: 7 };
    expect(searchPatches(list, 'echo', bo).map((p) => p._id)).toEqual(['1', '3']);
    expect(isOwn(list[2], { loggedIn: false, display_name: 'Bo' })).toBe(false);
  });
});

describe('scopeCss', () => {
  it('puts :root and body on the scope root and wraps the rest in @scope', () => {
    const css = ':root { --a: 1; }\nbody { margin: 0; }\ntbody td, .body { x: 1; }\nheader, main { y: 2; }';
    expect(scopeCss(css, '.page')).toBe('@scope (.page) {\n:scope { --a: 1; }\n:scope { margin: 0; }\ntbody td, .body { x: 1; }\nheader, main { y: 2; }\n}\n');
  });
});

// The page's own styles (issue120): the library's look round the devices, the rack's own theme kept on the panels.
describe('the Rack page styles', () => {
  // read from the files: Vitest's CSS handling gives a stylesheet's ?raw import empty
  const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  it('maps the rack theme to the library palette and keeps the panels\' own', () => {
    const pageCss = read('./RackPage.css');
    const styleCss = read('../../vendor/owl-rack/style.css');
    const scoped = scopeCss(pageCss, '.owl-rack-page');
    const block = (sel) => {
      const i = scoped.indexOf(sel + ' {');
      expect(i).toBeGreaterThan(-1);
      return scoped.slice(i, scoped.indexOf('}', i));
    };
    const vars = (text) => Object.fromEntries([...text.matchAll(/(--[a-z]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
    // round the devices: the library's orange, greys and white boxes
    const page = vars(block(':scope'));
    expect(page['--accent']).toBe('#ed7800');
    expect(page['--bg']).toBe('#f4f4f4');
    expect(page['--card']).toBe('#fff');
    // the drawings: every theme variable of the vendored style.css's :root, at its own value
    const own = vars(styleCss.slice(styleCss.indexOf(':root {'), styleCss.indexOf('}', styleCss.indexOf(':root {'))));
    const panels = vars(block('.rack-svg, .rack-row .panel-host'));
    for (const [k, v] of Object.entries(own)) expect(panels[k]).toBe(v);
  });
});
