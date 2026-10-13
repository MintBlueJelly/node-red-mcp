import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NodeRedHttpError, NodeRedUnreachableError, ToolError } from '../src/errors.ts';
import { createClient } from '../src/nodered.ts';

function client(body: unknown, status = 200) {
  return createClient({
    baseUrl: 'http://nodered.invalid:1880/',
    token: 'tok',
    timeoutMs: 1000,
    fetchImpl: async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' }
      })
  });
}

describe('createClient', () => {
  it('refuses a flow array with an object it cannot identify, rather than dropping it', async () => {
    const flows = [
      { id: 'A', type: 'tab' },
      { id: 7, type: 'comment', z: 'A' }
    ];
    await assert.rejects(
      client({ rev: 'r', flows }).getFlows(),
      err => err instanceof ToolError && /flow object 1 has no string id/.test(err.message)
    );
    assert.deepEqual(await client({ rev: 'r', flows: [flows[0]] }).getFlows(), {
      rev: 'r',
      flows: [flows[0]]
    });
  });

  it('names the request and status of an error, and the cause when Node-RED does not answer', async () => {
    await assert.rejects(
      client({ message: 'Unauthorized' }, 401).getSettings(),
      err =>
        err instanceof NodeRedHttpError &&
        err.status === 401 &&
        err.message === 'Node-RED answered GET /settings with 401: Unauthorized'
    );
    const down = createClient({
      baseUrl: 'http://nodered.invalid:1880',
      token: undefined,
      timeoutMs: 1000,
      fetchImpl: async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      }
    });
    await assert.rejects(
      down.getFlows(),
      err =>
        err instanceof NodeRedUnreachableError &&
        err.message === 'Node-RED did not answer GET /flows: ECONNREFUSED'
    );
  });
});
