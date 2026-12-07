import { describe, expect, it } from 'vitest';
import { connectToServer } from '../app/connect';
import { createWorld } from '../app/test-support/world';
import { writeDeviceState } from './server-config';
import { loadServerHistory, MAX_SERVER_HISTORY, recordServerConnected } from './server-history';

describe('server history', () => {
  it('a fresh device remembers nothing', async () => {
    const world = await createWorld();
    expect(await loadServerHistory(world.db)).toEqual([]);
  });

  it('records connections most recent first, without duplicates, capped', async () => {
    const world = await createWorld();
    await recordServerConnected(world.db, 'https://a.example.test');
    await recordServerConnected(world.db, 'https://b.example.test');
    await recordServerConnected(world.db, 'https://a.example.test');
    expect(await loadServerHistory(world.db)).toEqual(['https://a.example.test', 'https://b.example.test']);
    for (let n = 0; n < MAX_SERVER_HISTORY + 2; n++) await recordServerConnected(world.db, `https://s${n}.example.test`);
    const history = await loadServerHistory(world.db);
    expect(history).toHaveLength(MAX_SERVER_HISTORY);
    expect(history[0]).toBe(`https://s${MAX_SERVER_HISTORY + 1}.example.test`);
  });

  it('a successful connect records the server', async () => {
    const world = await createWorld();
    await connectToServer(world.services, world.server.origin);
    expect(await loadServerHistory(world.db)).toEqual([world.server.origin]);
  });

  it('a stored server_url from before history existed still leads the list', async () => {
    const world = await createWorld();
    await writeDeviceState(world.db, 'server_url', 'https://old.example.test');
    expect(await loadServerHistory(world.db)).toEqual(['https://old.example.test']);
  });

  it('damaged rows are dropped, never offered', async () => {
    const world = await createWorld();
    await writeDeviceState(world.db, 'server_url', 'not a url at all');
    await writeDeviceState(world.db, 'server_history', JSON.stringify(['https://ok.example.test', 'garbage', 42]));
    expect(await loadServerHistory(world.db)).toEqual(['https://ok.example.test']);
    await writeDeviceState(world.db, 'server_history', '{not json');
    expect(await loadServerHistory(world.db)).toEqual([]);
  });
});
