import { describe, it, expect, vi } from 'vitest';

// The pages are not needed to look at the route table (and pull in the whole app).
vi.mock('containers', () => {
  const page = () => null;
  return Object.fromEntries([ 'App', 'PatchListPage', 'AuthorPage', 'PatchDetailsPage', 'CreateAndEditPatchPage', 'PatchNotFoundPage', 'DevicePage',
    'RackPage', 'CompositionPage', 'LoginPage', 'CollectionsPage', 'CollectionPage', 'EditCollectionPage' ].map(name => [ name, page ]));
});

import routes, { routesFor } from './routes';

const paths = list => list[0].children.map(route => route.path);

describe('routes', () => {
  it('has no composition editor route when composition is off', () => {
    expect(paths(routesFor({ composition: false }))).not.toContain('compose/:id?');
  });

  it('has the composition editor route when composition is on', () => {
    expect(paths(routesFor({ composition: true }))).toContain('compose/:id?');
  });

  it('is off in a default build', () => {
    expect(paths(routes)).not.toContain('compose/:id?');
  });
});
