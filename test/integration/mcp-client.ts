// A real MCP client over Streamable HTTP, so tests exercise the same protocol path as a client.
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { NOTICE } from '../../src/registry.ts';

export interface McpTestClient {
  client: Client;
  /** Calls a tool and returns its parsed JSON; `isError` results come back as `{ isError, ...body }`. */
  call(name: string, args?: Record<string, unknown>): Promise<any>;
  close(): Promise<void>;
}

export async function connect(url: string): Promise<McpTestClient> {
  const client = new Client({ name: 'node-red-mcp-test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  return {
    client,
    async call(name, args = {}) {
      const res = await client.callTool({ name, arguments: args });
      const content = res.content[0];
      assert.equal(content?.type, 'text');
      const [notice, ...rest] = (content?.type === 'text' ? content.text : '').split('\n');
      assert.equal(notice, NOTICE);
      const body = JSON.parse(rest.join('\n'));
      return res.isError ? { isError: true, ...body } : body;
    },
    close: () => client.close()
  };
}
