// The composition editor is off unless COMPOSITION_ENABLED is set: its routes are not mounted, so every one is a
// 404, signed in or not. The routes with the setting on are tested in compositions.test.js.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

let api;
let alice;
const id = '0'.repeat(24);

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
});
afterAll(() => api.close());

describe('/compositions by default', () => {
  it('answers 404 to every route, signed in or not', async () => {
    for (const cookie of [ undefined, alice ]) {
      for (const [ method, url ] of [ [ 'GET', '/compositions' ], [ 'POST', '/compositions' ], [ 'GET', '/compositions/' + id ],
        [ 'PUT', '/compositions/' + id ], [ 'POST', '/compositions/' + id + '/build' ] ]) {
        const response = await api.request(method, url, { body: method === 'GET' ? undefined : {}, cookie });
        expect(response.status, `${method} ${url}`).toBe(404);
      }
    }
  });
});
