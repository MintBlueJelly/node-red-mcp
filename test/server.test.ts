import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { describe, it } from 'node:test';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { NOTICE } from '../src/registry.ts';
import { httpListener, serverFactory } from '../src/server.ts';
import { TOOLS } from '../src/tools.ts';
import { testContext } from './support.ts';

const INITIALIZE = {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'test', version: '0' }
};

async function rpc(method: string, params?: unknown): Promise<any> {
  const handler = createMcpHandler(serverFactory(TOOLS, testContext(), 'test'));
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    })
  );
  const text = await response.text();
  const data = text.split('\n').find(line => line.startsWith('data: '));
  const message = JSON.parse(data ? data.slice(6) : text);
  return message.result ?? message;
}

describe('MCP', () => {
  it('lists every tool with a title and annotations, and inputs that reject unknown keys', async () => {
    const { tools } = await rpc('tools/list');
    assert.equal(tools.length, TOOLS.length);
    for (const tool of tools) {
      assert.match(tool.name, /^[a-z]+(_[a-z]+)+$/);
      // Clients and gateways prefix names (server, plugin, workload); 25 leaves ~40 of a 64 limit.
      assert.ok(tool.name.length <= 25, tool.name);
      assert.equal(typeof tool.title, 'string', tool.name);
      assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', tool.name);
      assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    }
  });

  it('refuses an unknown argument instead of dropping it', async () => {
    const result = await rpc('tools/call', { name: 'get_debug_messages', arguments: { bogus: 1 } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Unrecognized key: "bogus"/);
  });

  it('starts a tool result with the data notice', async () => {
    const result = await rpc('tools/call', { name: 'list_flows', arguments: {} });
    const [notice, ...rest] = result.content[0].text.split('\n');
    assert.equal(notice, NOTICE);
    assert.deepEqual(
      JSON.parse(rest.join('\n')).tabs.map((t: { id: string }) => t.id),
      ['A', 'B', 'C', 'D', 'E']
    );
  });

  it('advertises no list_changed notifications', async () => {
    const result = await rpc('initialize', INITIALIZE);
    assert.equal(result.capabilities.tools.listChanged, false);
  });

  it('answers resources and prompts with empty lists, not -32601', async () => {
    assert.deepEqual(await rpc('resources/list'), { resources: [] });
    assert.deepEqual(await rpc('resources/templates/list'), { resourceTemplates: [] });
    assert.deepEqual(await rpc('prompts/list'), { prompts: [] });
  });
});

describe('HTTP', () => {
  // A web page whose name resolves to this server's address must not reach the tools.
  it('refuses web pages on other origins with 403; clients without Origin pass', async () => {
    const logs: unknown[] = [];
    const handler = createMcpHandler(serverFactory(TOOLS, testContext(), 'test'));
    const server = createServer(
      httpListener(toNodeHandler(handler), {
        health: () => ({ connected: true }),
        log: (event, fields) => logs.push({ event, ...fields }),
        allowedOrigins: ['tools.example.test']
      })
    );
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = async (origin?: string) =>
      (
        await fetch(`${base}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...(origin === undefined ? {} : { Origin: origin })
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: INITIALIZE })
        })
      ).status;
    try {
      assert.equal(await post(), 200);
      assert.equal(await post('http://localhost:6274'), 200);
      assert.equal(await post('http://[::1]:6274'), 200);
      assert.equal(await post('https://tools.example.test'), 200);
      assert.equal(await post('http://attacker.example:8080'), 403);
      assert.equal(await post('http://tools.example.test.attacker.example'), 403);
      assert.equal(await post('null'), 403);
      assert.equal(logs.length, 3);
      assert.deepEqual(logs[0], {
        event: 'http',
        refused: 'origin',
        origin: 'http://attacker.example:8080'
      });
    } finally {
      server.close();
      await handler.close();
    }
  });

  it('serves /healthz without calling Node-RED, and 404 elsewhere', async () => {
    const server = createServer(
      httpListener(() => assert.fail('not /mcp'), {
        health: () => ({ connected: false }),
        log: () => {}
      })
    );
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const health = await fetch(`${base}/healthz`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: 'ok', comms: { connected: false } });
      assert.equal((await fetch(`${base}/other`)).status, 404);
    } finally {
      server.close();
    }
  });

  // fetch() cannot send this target; a raw request can, and anyone who reaches the port may.
  it('answers a request target that is no URL path with 404, and keeps serving', async () => {
    const server = createServer(
      httpListener(() => assert.fail('not /mcp'), { health: () => ({}), log: () => {} })
    );
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const statusLine = await new Promise<string>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () =>
          socket.end('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
        );
        socket.once('data', data => resolve(data.toString().split('\r\n')[0] ?? ''));
        socket.once('error', reject);
        socket.once('close', () => reject(new Error('closed without an answer')));
        socket.setTimeout(5000, () => socket.destroy(new Error('no answer within 5 s')));
      });
      assert.equal(statusLine, 'HTTP/1.1 404 Not Found');
      assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
    } finally {
      server.close();
    }
  });
});
