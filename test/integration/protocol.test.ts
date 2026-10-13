// The HTTP surface as a proxy in front of it sees it: the protocol revisions clients negotiate
// today, both answer framings, and no session id to lose.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  type McpServerProcess,
  type NodeRed,
  startNodeRed,
  startServer,
  waitFor
} from './harness.ts';

let nr: NodeRed;
let srv: McpServerProcess;

before(async () => {
  nr = await startNodeRed();
  srv = await startServer(nr.url);
});

after(async () => {
  await srv?.stop();
  await nr?.cleanup();
});

const MODERN = '2026-07-28';
const MODERN_META = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' },
  'io.modelcontextprotocol/clientCapabilities': {}
};

// A 2025 answer comes as one SSE event, a 2026 one as plain JSON; both carry one JSON-RPC message.
async function rpc(method: string, params: unknown, extraHeaders: Record<string, string> = {}) {
  const res = await fetch(`${srv.url}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...extraHeaders
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  const text = await res.text();
  const data = text.split('\n').find(line => line.startsWith('data: '));
  return {
    status: res.status,
    type: res.headers.get('content-type') ?? '',
    session: res.headers.get('mcp-session-id'),
    body: JSON.parse(data ? data.slice(6) : text)
  };
}

describe('Streamable HTTP, stateless', () => {
  for (const version of ['2025-11-25', '2025-06-18']) {
    it(`initializes with protocol ${version}, without a session`, async () => {
      const res = await rpc('initialize', {
        protocolVersion: version,
        capabilities: {},
        clientInfo: { name: 'test', version: '0' }
      });
      assert.equal(res.status, 200);
      assert.equal(res.session, null);
      assert.equal(res.body.result.protocolVersion, version);
      assert.equal(res.body.result.serverInfo.name, 'node-red-mcp');
    });
  }

  it('answers tools/list without an initialize on the same connection', async () => {
    const res = await rpc('tools/list', {}, { 'mcp-protocol-version': '2025-11-25' });
    assert.equal(res.body.result.tools.length, 17);
    for (const tool of res.body.result.tools) {
      assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    }
  });

  it(`serves protocol ${MODERN} without initialize, in JSON`, async () => {
    const headers = { 'mcp-protocol-version': MODERN };
    const discover = await rpc(
      'server/discover',
      { _meta: MODERN_META },
      { ...headers, 'mcp-method': 'server/discover' }
    );
    assert.equal(discover.status, 200);
    assert.match(discover.type, /application\/json/);
    assert.deepEqual(discover.body.result.supportedVersions, [MODERN]);
    const list = await rpc(
      'tools/list',
      { _meta: MODERN_META },
      { ...headers, 'mcp-method': 'tools/list' }
    );
    assert.equal(list.body.result.tools.length, 17);
  });

  it('refuses a web page on another origin with 403', async () => {
    const res = await rpc(
      'initialize',
      {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'test', version: '0' }
      },
      { Origin: 'http://attacker.example' }
    );
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, -32000);
    await waitFor(() => srv.logs.some(line => line.includes('"refused":"origin"')), {
      what: 'the refusal in the log',
      timeoutMs: 2000
    });
  });

  it('refuses GET and DELETE, and serves /healthz', async () => {
    assert.equal((await fetch(`${srv.url}/mcp`)).status, 405);
    assert.equal((await fetch(`${srv.url}/mcp`, { method: 'DELETE' })).status, 405);
    const health = await srv.health();
    assert.equal(health.status, 'ok');
    assert.equal(health.comms.connected, true);
  });
});
