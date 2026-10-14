// Streamable HTTP, stateless: every POST gets a fresh MCP server over the shared process state.
// A gateway in front of it may probe it every few seconds for every client it serves, and a
// stateless server has no sessions to pile up or to lose on restart.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { originValidation } from '@modelcontextprotocol/node';
import { McpServer } from '@modelcontextprotocol/server';
import type { Log } from './log.ts';
import { type Context, invoke, type Tool } from './registry.ts';

type Listener = (req: IncomingMessage, res: ServerResponse) => unknown;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

/**
 * The HTTP front. /healthz never calls the Admin API: liveness probes and gateway health checks
 * must not load Node-RED; it reports the /comms connection instead. /mcp sits behind an Origin
 * check against DNS rebinding, where a web page resolves its own name to this server's address:
 * browsers send Origin on every POST and other clients send none, so a present Origin must be
 * localhost or listed. Host is not checked, since gateways and sidecars dial this server by any
 * name.
 */
export function httpListener(
  mcp: Listener,
  {
    health,
    log,
    allowedOrigins = []
  }: { health: () => unknown; log: Log; allowedOrigins?: string[] }
): Listener {
  const validOrigin = originValidation(['localhost', '127.0.0.1', '[::1]', ...allowedOrigins]);
  return (req, res) => {
    // URL.parse, not new URL(): the constructor throws on a target such as "//[", and a throw here
    // ends the process.
    const path = URL.parse(req.url ?? '/', 'http://localhost')?.pathname;
    if (path === '/healthz') sendJson(res, 200, { status: 'ok', comms: health() });
    else if (path !== '/mcp') sendJson(res, 404, { error: 'not found' });
    else if (validOrigin(req, res)) void mcp(req, res);
    else log('http', { refused: 'origin', origin: req.headers.origin });
  };
}

export function serverFactory(tools: Tool[], ctx: Context, version: string): () => McpServer {
  return () => {
    const server = new McpServer({ name: 'node-red-mcp', version });
    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input,
          annotations: tool.annotations
        },
        args => invoke(tool, args, ctx)
      );
    }

    // Neither resources nor prompts are offered, but some aggregating gateways probe every surface
    // and mark a backend that answers -32601 as degraded, so both answer empty lists. The tool
    // list is fixed for the process lifetime, so no list_changed notifications are sent.
    server.server.registerCapabilities({
      tools: { listChanged: false },
      resources: {},
      prompts: {}
    });
    server.server.setRequestHandler('resources/list', async () => ({ resources: [] }));
    server.server.setRequestHandler('resources/templates/list', async () => ({
      resourceTemplates: []
    }));
    server.server.setRequestHandler('prompts/list', async () => ({ prompts: [] }));

    return server;
  };
}
