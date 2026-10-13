// Runs a real Node-RED (the pinned devDependency, the same runtime as the production image) and this
// server as child processes, so tests can restart or pause Node-RED and read both logs.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FlowObject } from '../../src/nodered.ts';
import { COUNTERS, fixtureFlows } from '../fixture.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const NODE_RED = join(ROOT, 'node_modules', 'node-red', 'red.js');
const SERVER = join(ROOT, 'src', 'main.ts');
const H = {
  'Node-RED-API-Version': 'v2',
  'Content-Type': 'application/json',
  Accept: 'application/json'
};

export const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

export async function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

export async function waitFor<T>(
  check: () => Promise<T> | T,
  { timeoutMs = 30000, intervalMs = 250, what = 'condition' } = {}
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      last = await check();
      if (last) return last as NonNullable<T>;
    } catch (err) {
      last = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`timed out waiting for ${what}: ${last instanceof Error ? last.message : last}`);
}

function capture(proc: ChildProcess, lines: string[]): void {
  for (const stream of [proc.stdout, proc.stderr]) {
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk: string) => lines.push(...chunk.split(/\r?\n/).filter(Boolean)));
  }
}

async function stopProcess(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  const exited = new Promise(r => proc.once('exit', r));
  proc.kill();
  await exited;
}

export interface NodeRed {
  url: string;
  logs: string[];
  api(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>
  ): Promise<{ status: number; body: any }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  signal(sig: NodeJS.Signals): void;
  seed(flows?: FlowObject[], keys?: string[]): Promise<void>;
  context(key: string): Promise<unknown>;
  counters(keys?: string[]): Promise<Record<string, number>>;
  /**
   * Runs `action` and returns its result and the On Start counters that moved. After a deploy it
   * waits for Node-RED to log that the flows started, so a restart that comes late is still seen.
   */
  restartedBy(
    action: () => Promise<any>,
    keys?: string[]
  ): Promise<{ result: any; moved: string[] }>;
  cleanup(): Promise<void>;
}

export async function startNodeRed(): Promise<NodeRed> {
  const userDir = mkdtempSync(join(tmpdir(), 'nr-mcp-test-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let proc: ChildProcess | null = null;
  const nr: NodeRed = {
    url,
    logs: [],
    async api(method, path, body, headers = {}) {
      const res = await fetch(url + path, {
        method,
        headers: { ...H, ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const text = await res.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
      return { status: res.status, body: json };
    },
    async start() {
      proc = spawn(process.execPath, [NODE_RED, '--userDir', userDir, '--port', String(port)], {
        cwd: ROOT
      });
      capture(proc, nr.logs);
      await waitFor(async () => (await fetch(`${url}/settings`)).ok, { what: 'Node-RED to start' });
    },
    stop: () => stopProcess(proc),
    async restart() {
      await nr.stop();
      await nr.start();
    },
    signal(sig) {
      proc?.kill(sig);
    },
    async seed(flows = fixtureFlows(), keys = COUNTERS) {
      const res = await nr.api('POST', '/flows', { flows }, { 'Node-RED-Deployment-Type': 'full' });
      if (res.status !== 200)
        throw new Error(`seeding failed: ${res.status} ${JSON.stringify(res.body)}`);
      await waitFor(async () => Object.values(await nr.counters(keys)).some(v => v === 1), {
        what: 'flows to start'
      });
      await sleep(500);
    },
    async context(key) {
      const res = await nr.api('GET', `/context/global/${encodeURIComponent(key)}`);
      return res.body?.msg;
    },
    async counters(keys = COUNTERS) {
      const out: Record<string, number> = {};
      for (const k of keys) {
        const v = await nr.context(`start_${k}`);
        out[k] = v === undefined || v === '(undefined)' ? 0 : Number(v);
      }
      return out;
    },
    async restartedBy(action, keys = COUNTERS) {
      const before = await nr.counters(keys);
      const from = nr.logs.length;
      const result = await action();
      if (result?.result === 'deployed' || result?.result === 'deleted') {
        await waitFor(() => nr.logs.slice(from).some(l => /Started (modified )?flows/.test(l)), {
          what: 'Node-RED to start the flows'
        });
      }
      await sleep(200);
      const after = await nr.counters(keys);
      return {
        result,
        moved: Object.keys(after)
          .filter(k => after[k] !== before[k])
          .sort()
      };
    },
    async cleanup() {
      await nr.stop();
      rmSync(userDir, { recursive: true, force: true });
    }
  };
  await nr.start();
  return nr;
}

export interface McpServerProcess {
  url: string;
  logs: string[];
  health(): Promise<any>;
  stop(): Promise<void>;
}

export async function startServer(
  nodeRedUrl: string,
  env: Record<string, string> = {}
): Promise<McpServerProcess> {
  const port = await freePort();
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: { ...process.env, NODE_RED_URL: nodeRedUrl, PORT: String(port), HOST: '127.0.0.1', ...env }
  });
  const srv: McpServerProcess = {
    url: `http://127.0.0.1:${port}`,
    logs: [],
    health: async () => (await fetch(`${srv.url}/healthz`)).json(),
    stop: () => stopProcess(proc)
  };
  capture(proc, srv.logs);
  await waitFor(async () => (await srv.health()).comms.connected, {
    what: 'the server to connect to Node-RED'
  });
  return srv;
}
