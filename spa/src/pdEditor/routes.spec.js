import { describe, it, expect, vi } from 'vitest';
import { matchRoutes } from 'react-router-dom';

// Some actions import `dispatch` from src/index.js, which renders the whole app; not wanted here.
vi.mock('../index', () => ({ dispatch: () => {} }));

import routes from '../routes';

const leaf = (path) => {
  const m = matchRoutes(routes, path);
  return m && m[m.length - 1];
};

describe('routes', () => {
  it('has the editor route under the patch, with the seoName', () => {
    const m = leaf('/patch/my-patch/editor');
    expect(m.route.path).toBe('patch/:patchSeoName/editor');
    expect(m.params.patchSeoName).toBe('my-patch');
  });

  it('keeps the patch page and its optional seoName', () => {
    expect(leaf('/patch/my-patch').route.path).toBe('patch/:patchSeoName?');
    expect(leaf('/patch').route.path).toBe('patch/:patchSeoName?');
  });
});
