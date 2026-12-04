// The devices of a user: GET and POST /me/devices, DELETE /me/devices/:id. Owner only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from './helpers/harness.js';

let api;
let alice;
let bob;

const list = cookie => api.request('GET', '/me/devices', { cookie });
const add = (body, cookie = alice) => api.request('POST', '/me/devices', { body, cookie });

beforeAll(async () => {
  api = await startApi();
  alice = api.addUser('alice', { id: 7 });
  bob = api.addUser('bob', { id: 8 });
});
afterAll(() => api.close());
beforeEach(() => api.db.get('devices').remove({}));

describe('/me/devices', () => {
  it('is for signed-in users only', async () => {
    expect((await list()).status).toBe(401);
    expect((await api.request('POST', '/me/devices', { body: { name: 'OWL-MIDI' } })).status).toBe(401);
    expect((await api.request('DELETE', '/me/devices/' + '0'.repeat(24))).status).toBe(401);
  });

  it('records a device and lists it', async () => {
    const created = await add({ name: ' OWL-MIDI ', uid: 'abc123', model: 'OWL Modular', firmware: 'v21' });
    expect(created.status).toBe(201);
    expect(created.body.result).toMatchObject({ name: 'OWL-MIDI', uid: 'abc123', key: 'uid:abc123', model: 'OWL Modular', firmware: 'v21' });
    const { status, body } = await list(alice);
    expect(status).toBe(200);
    expect(body.result).toHaveLength(1);
    expect(body.result[0].id).toBe(created.body.result.id);
  });

  it('updates the device it already has instead of adding a second one', async () => {
    const first = await add({ name: 'OWL-MIDI', uid: 'abc' });
    const again = await add({ name: 'OWL-MIDI renamed', uid: 'abc' });
    expect(again.status).toBe(200);
    expect(again.body.result.id).toBe(first.body.result.id);
    const { body } = await list(alice);
    expect(body.result).toHaveLength(1);
    expect(body.result[0].name).toBe('OWL-MIDI renamed');
  });

  it('keys a device without a UID by its port name, and adopts the UID later', async () => {
    const first = await add({ name: 'OWL-MIDI' });
    expect(first.body.result.key).toBe('port:OWL-MIDI');
    expect((await add({ name: 'OWL-MIDI' })).status).toBe(200);
    const adopted = await add({ name: 'OWL-MIDI', uid: 'u1' });
    expect(adopted.body.result).toMatchObject({ id: first.body.result.id, key: 'uid:u1' });
    expect((await list(alice)).body.result).toHaveLength(1);
  });

  it('lists the most recently connected first', async () => {
    await add({ name: 'one' });
    await new Promise(r => setTimeout(r, 5));
    await add({ name: 'two' });
    await new Promise(r => setTimeout(r, 5));
    await add({ name: 'one' });
    expect((await list(alice)).body.result.map(d => d.name)).toEqual([ 'one', 'two' ]);
  });

  it('keeps each user\'s devices to themselves', async () => {
    const mine = await add({ name: 'OWL-MIDI', uid: 'abc' });
    expect((await list(bob)).body.result).toEqual([]);
    expect((await api.request('DELETE', `/me/devices/${mine.body.result.id}`, { cookie: bob })).status).toBe(404);
    expect((await list(alice)).body.result).toHaveLength(1);
    expect((await add({ name: 'OWL-MIDI', uid: 'abc' }, bob)).status).toBe(201); // same device, own record
  });

  it('deletes a device', async () => {
    const mine = await add({ name: 'OWL-MIDI' });
    const res = await api.request('DELETE', `/me/devices/${mine.body.result.id}`, { cookie: alice });
    expect(res.status).toBe(200);
    expect((await list(alice)).body.result).toEqual([]);
    expect((await api.request('DELETE', `/me/devices/${mine.body.result.id}`, { cookie: alice })).status).toBe(404);
    expect((await api.request('DELETE', '/me/devices/nope', { cookie: alice })).status).toBe(400);
  });

  it('validates the input', async () => {
    expect((await add({})).body).toMatchObject({ status: 400, field: 'name' });
    expect((await add({ name: 5 })).status).toBe(400);
    expect((await add({ name: 'a\u0000b' })).status).toBe(400);
    expect((await add({ name: 'x'.repeat(101) })).status).toBe(400);
    expect((await add({ name: 'ok', uid: { $ne: 1 } })).body.field).toBe('uid');
    expect((await add({ name: 'x'.repeat(100) })).status).toBe(201);
  });

  it('stops at 20 devices per user, but still updates one it has', async () => {
    for (let i = 0; i < 20; i++) {
      expect((await add({ name: `dev-${i}` })).status).toBe(201);
    }
    const over = await add({ name: 'one-too-many' });
    expect(over.status).toBe(409);
    expect((await add({ name: 'dev-3' })).status).toBe(200);
    expect((await add({ name: 'bobs' }, bob)).status).toBe(201);
  });
});
