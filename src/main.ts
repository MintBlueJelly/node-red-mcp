import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Comms, commsUrl } from './comms.ts';
import { type Config, loadConfig } from './config.ts';
import { log } from './log.ts';
import { createClient } from './nodered.ts';
import { Ring } from './ring.ts';
import { httpListener, serverFactory } from './server.ts';
import { TOOLS } from './tools.ts';
import { createWriter } from './writer.ts';

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version?: string };

let config: Config;
try {
  config = loadConfig();
} catch (err) {
  process.stderr.write(`node-red-mcp: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
}

const client = createClient({
  baseUrl: config.nodeRedUrl,
  token: config.nodeRedToken,
  timeoutMs: config.requestTimeoutMs
});
const ring = new Ring({ maxItems: config.debugBufferItems, maxBytes: config.debugBufferBytes });
const comms = new Comms({
  url: commsUrl(config.nodeRedUrl),
  token: config.nodeRedToken,
  ring,
  heartbeatTimeoutMs: config.heartbeatTimeoutMs,
  log
});
const ctx = {
  client,
  comms,
  ring,
  config,
  log,
  injects: new Map<string, number>(),
  write: createWriter({ client, log })
};

const handler = createMcpHandler(serverFactory(TOOLS, ctx, version ?? '0.0.0'), {
  onerror: error => log('http', { error: error.message })
});
const server = createServer(
  httpListener(toNodeHandler(handler), {
    health: () => comms.state(),
    log,
    allowedOrigins: config.allowedOrigins
  })
);

comms.start();
server.listen(config.port, config.host, () =>
  log('listening', { version, port: config.port, nodeRed: config.nodeRedUrl })
);

function shutdown(signal: string): void {
  log('shutdown', { signal });
  comms.stop();
  // Calls in flight finish first: a deploy cut off mid-request leaves its client without a result.
  server.close(() => void handler.close().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
