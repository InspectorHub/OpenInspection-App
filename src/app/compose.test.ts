import { describe, expect, it } from 'vitest';
import { connectToServer } from './connect';
import { createWorld } from './test-support/world';

describe('composition', () => {
  it('sends the client platform and version on every request', async () => {
    const world = await createWorld({ appVersion: '2.3.4' });
    await connectToServer(world.services, world.server.origin);
    expect(world.server.requests.length).toBeGreaterThan(0);
    for (const request of world.server.requests) {
      expect(request.headers['x-client-platform']).toBe('android');
      expect(request.headers['x-client-version']).toBe('2.3.4');
    }
  });

  it.each(['windows', 'android'] as const)('sends X-Client-Platform %s when composed for it', async (platform) => {
    const world = await createWorld({ platform, appVersion: '2.3.4' });
    await connectToServer(world.services, world.server.origin);
    expect(world.server.requests.length).toBeGreaterThan(0);
    for (const request of world.server.requests) {
      expect(request.headers['x-client-platform']).toBe(platform);
      expect(request.headers['x-client-version']).toBe('2.3.4');
    }
  });

  it('ready settles after the legacy hub-cache purge, so composition can gate on it', async () => {
    const world = await createWorld();
    await world.services.kv.set('hub.detail.https://a.test.i1', '{}');
    // A fresh composition over the same store purges it; ready is that purge.
    const { composeWith } = await import('./compose');
    const services = composeWith({
      db: world.services.db,
      files: world.services.files,
      store: { get: async () => null, set: async () => {}, remove: async () => {} } as never,
      fetch: async () => { throw new Error('offline'); },
      authSession: {} as never,
      clock: world.services.clock,
      platform: 'android',
      appVersion: '2.3.4',
      kv: world.services.kv,
    });
    await services.ready;
    expect(await world.services.kv.get('hub.detail.https://a.test.i1')).toBeNull();
  });

  it('has no gallery to save to by default, so nothing offers to, and the choice to save is off', async () => {
    const world = await createWorld();
    expect(world.services.photoGallery.available()).toBe(false);
    expect(await world.services.gallerySetting.get()).toBe(false);
  });
});
