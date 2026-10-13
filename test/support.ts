import type { Context } from '../src/registry.ts';
import { Ring } from '../src/ring.ts';
import { createWriter } from '../src/writer.ts';
import { type FakeClient, fakeClient } from './fake.ts';

export interface TestContext extends Context {
  client: FakeClient & { injected: string[] };
  logs: Array<Record<string, unknown>>;
}

/** A tool context over the fake Admin API, with /comms disconnected and log lines collected. */
export function testContext(overrides: Partial<Context> = {}): TestContext {
  const client = Object.assign(fakeClient(), { injected: [] as string[] });
  client.inject = async (id: string) => {
    await new Promise(r => setTimeout(r, 10));
    client.injected.push(id);
    return null;
  };
  const logs: Array<Record<string, unknown>> = [];
  const log = (event: string, fields: Record<string, unknown> = {}) =>
    logs.push({ event, ...fields });
  const comms = {
    statuses: new Map(),
    lastDeployAt: null,
    runtimeState: null,
    state: () => ({ connected: false, since: undefined, reconnects: undefined })
  };
  return {
    client,
    comms: comms as unknown as Context['comms'],
    ring: new Ring({ maxItems: 10, maxBytes: 1e6 }),
    config: {
      nodeRedUrl: 'http://127.0.0.1:1880',
      nodeRedToken: undefined,
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: [],
      requestTimeoutMs: 1000,
      heartbeatTimeoutMs: 45000,
      debugBufferItems: 10,
      debugBufferBytes: 1e6,
      resultMaxChars: 40000,
      injectCooldownMs: 10000
    },
    log,
    injects: new Map(),
    write: createWriter({ client }),
    logs,
    ...overrides
  } as TestContext;
}
