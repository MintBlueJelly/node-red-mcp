import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as z from 'zod';
import { NodeRedHttpError, NodeRedUnreachableError, ToolError } from '../src/errors.ts';
import { defineTool, invoke, NOTICE, READ, WRITE } from '../src/registry.ts';
import { testContext } from './support.ts';

const CANARY = 'sk-canary0123456789';

function tool(run: () => Promise<unknown>, { verbatim = false, write = false } = {}) {
  return defineTool({
    name: 'probe_tool',
    title: 'Probe',
    description: 'test',
    input: z.strictObject({ id: z.string().optional(), etag: z.string().optional() }),
    annotations: write ? WRITE : READ,
    verbatim,
    run
  });
}

function body(result: { content: Array<{ type: string; text?: string }> }): any {
  const [notice, ...rest] = (result.content[0]?.text ?? '').split('\n');
  assert.equal(notice, NOTICE);
  return JSON.parse(rest.join('\n'));
}

describe('invoke', () => {
  it('starts every result with the data notice, and scrubs keys and tokens', async () => {
    const result = await invoke(
      tool(async () => ({ msg: `Bearer abcdefghijkl and ${CANARY}` })),
      {},
      testContext()
    );
    assert.deepEqual(body(result as any), { msg: '<redacted> and <redacted>' });
  });

  it('returns a verbatim result as it is, because a write takes it back', async () => {
    const result = await invoke(
      tool(async () => ({ url: `http://u:${CANARY}@example.test` }), { verbatim: true }),
      {},
      testContext()
    );
    assert.equal(body(result as any).url, `http://u:${CANARY}@example.test`);
  });

  it('replaces a large result with a preview and says how to narrow it', async () => {
    const ctx = testContext();
    ctx.config.resultMaxChars = 1000;
    const res = body(
      (await invoke(
        tool(async () => ({ big: 'x'.repeat(5000) })),
        {},
        ctx
      )) as any
    );
    assert.equal(res.truncated, true);
    assert.ok(res.preview.length <= 1000);
  });

  it('returns refusals with their detail, Node-RED errors with their status, and scrubs both', async () => {
    const ctx = testContext();
    const refusal = await invoke(
      tool(async () => {
        throw new ToolError('refused', { errors: [{ code: 'x' }] });
      }),
      {},
      ctx
    );
    assert.equal(refusal.isError, true);
    assert.deepEqual(body(refusal as any), { error: 'refused', errors: [{ code: 'x' }] });
    const upstream = await invoke(
      tool(async () => {
        throw new NodeRedHttpError(401, `Node-RED answered GET /flows with 401: ${CANARY}`);
      }),
      {},
      ctx
    );
    assert.deepEqual(body(upstream as any), {
      error: 'Node-RED answered GET /flows with 401: <redacted>',
      status: 401
    });
    const down = await invoke(
      tool(async () => {
        throw new NodeRedUnreachableError('Node-RED did not answer GET /flows: ECONNREFUSED');
      }),
      {},
      ctx
    );
    assert.deepEqual(body(down as any), {
      error: 'Node-RED did not answer GET /flows: ECONNREFUSED'
    });
    const bug = await invoke(
      tool(async () => {
        throw new TypeError('x is undefined');
      }),
      {},
      ctx
    );
    assert.deepEqual(body(bug as any), { error: 'internal error: x is undefined' });
  });

  it('logs one line per call; a write names its target and etag, never values', async () => {
    const ctx = testContext();
    await invoke(
      tool(async () => ({})),
      { id: 'A' },
      ctx
    );
    await invoke(
      tool(
        async () => {
          throw new Error(`failed with ${CANARY}`);
        },
        { write: true }
      ),
      { id: 'A', etag: 'e1', flow: { info: 'secret' } },
      ctx
    );
    assert.deepEqual(
      ctx.logs.map(({ ms: _, ...line }) => line),
      [
        { event: 'tool', name: 'probe_tool', ok: true },
        {
          event: 'tool',
          name: 'probe_tool',
          id: 'A',
          etag: 'e1',
          ok: false,
          error: 'failed with <redacted>'
        }
      ]
    );
  });
});
