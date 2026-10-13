// The editor's WebSocket (`/comms`): the only place Node-RED publishes node status, debug output,
// node warnings and errors, and runtime notifications. One long-lived connection per process.
import type { Log } from './log.ts';
import type { Ring } from './ring.ts';
import { asRecord, isPlainObject } from './values.ts';

const TOPICS = ['status/#', 'debug', 'notification/#'];
// Node-RED replays retained messages straight after a subscribe, with no time. The first message for
// a topic inside this window counts as a replay; a status that really changed in it looks the same.
const RETAINED_WINDOW_MS = 1000;
const LEVELS: Record<number, string> = { 20: 'error', 30: 'warn' };

export interface Status {
  fill: unknown;
  shape: unknown;
  text: unknown;
  /** When it arrived; null for a status replayed at connect, whose time Node-RED does not send. */
  at: number | null;
  retained: true | undefined;
}

/** The part of a WebSocket this client uses, so tests can drive a fake one. */
export type Socket = Pick<
  WebSocket,
  'send' | 'close' | 'onopen' | 'onmessage' | 'onerror' | 'onclose'
>;

export function commsUrl(nodeRedUrl: string): string {
  const url = new URL(nodeRedUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/comms`;
  return url.toString();
}

const iso = (t: number | null): string | undefined => (t ? new Date(t).toISOString() : undefined);

export class Comms {
  readonly statuses = new Map<string, Status>();
  connected = false;
  lastDeployAt: number | null = null;
  runtimeState: unknown = null;
  backoffMs = 1000;
  private readonly url: string;
  private readonly token: string | undefined;
  private readonly ring: Ring;
  private readonly heartbeatTimeoutMs: number;
  private readonly WebSocketImpl: new (
    url: string
  ) => Socket;
  private readonly log: Log;
  private readonly now: () => number;
  private replayed = new Set<string>();
  private since: number | null = null;
  private lastMessageAt: number | null = null;
  private reconnects = 0;
  private stopped = true;
  private ws: Socket | null = null;
  private watchdog: ReturnType<typeof setInterval> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor({
    url,
    token,
    ring,
    heartbeatTimeoutMs = 45000,
    WebSocketImpl = WebSocket,
    log = () => {},
    now = Date.now
  }: {
    url: string;
    token: string | undefined;
    ring: Ring;
    heartbeatTimeoutMs?: number;
    WebSocketImpl?: new (url: string) => Socket;
    log?: Log;
    now?: () => number;
  }) {
    this.url = url;
    this.token = token;
    this.ring = ring;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.WebSocketImpl = WebSocketImpl;
    this.log = log;
    this.now = now;
  }

  start(): void {
    this.stopped = false;
    this.connect();
    this.watchdog = setInterval(() => this.checkHeartbeat(), 5000);
    this.watchdog.unref?.();
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.watchdog);
    clearTimeout(this.retryTimer);
    this.ws?.close();
  }

  private connect(): void {
    // Doubles as the connect deadline: a handshake that hangs is closed by the watchdog too.
    this.lastMessageAt = this.now();
    let ws: Socket;
    try {
      ws = new this.WebSocketImpl(this.url);
    } catch (err) {
      this.log('comms', {
        state: 'connect-failed',
        error: err instanceof Error ? err.message : String(err)
      });
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.lastMessageAt = this.now();
      if (this.token) ws.send(JSON.stringify({ auth: this.token }));
      else this.subscribe(ws);
    };
    ws.onmessage = event => this.onMessage(ws, event.data);
    ws.onerror = () => {};
    ws.onclose = () => this.closed(ws);
  }

  private closed(ws: Socket): void {
    if (this.ws !== ws) return;
    const wasConnected = this.connected;
    this.connected = false;
    this.ws = null;
    if (wasConnected) this.log('comms', { state: 'disconnected' });
    if (!this.stopped) this.scheduleReconnect();
  }

  private subscribe(ws: Socket): void {
    for (const topic of TOPICS) ws.send(JSON.stringify({ subscribe: topic }));
    this.statuses.clear();
    this.replayed = new Set();
    this.connected = true;
    this.since = this.now();
    this.backoffMs = 1000;
    this.log('comms', { state: 'connected', url: this.url });
  }

  private scheduleReconnect(): void {
    clearTimeout(this.retryTimer);
    this.reconnects += 1;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 30000);
    this.retryTimer = setTimeout(() => this.connect(), delay);
    this.retryTimer.unref?.();
  }

  private checkHeartbeat(): void {
    const ws = this.ws;
    if (ws && this.lastMessageAt && this.now() - this.lastMessageAt > this.heartbeatTimeoutMs) {
      this.log('comms', { state: 'heartbeat-timeout' });
      this.closed(ws);
      try {
        ws.close();
      } catch {
        // already gone
      }
    }
  }

  private onMessage(ws: Socket, raw: unknown): void {
    this.lastMessageAt = this.now();
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }
    if (isPlainObject(parsed) && parsed.auth !== undefined) {
      if (parsed.auth === 'ok') this.subscribe(ws);
      else {
        this.log('comms', { state: 'auth-failed' });
        ws.close();
      }
      return;
    }
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) this.handle(asRecord(message));
  }

  private handle({ topic, data }: { topic?: unknown; data?: unknown }): void {
    if (typeof topic !== 'string') return;
    const at = this.now();
    const inWindow = this.since !== null && at - this.since < RETAINED_WINDOW_MS;
    // The replay sends each topic once, so a second message for a topic is live even inside the window.
    const retained = inWindow && !this.replayed.has(topic);
    if (inWindow) this.replayed.add(topic);
    if (topic.startsWith('status/')) {
      const id = topic.slice(7);
      const status = asRecord(data);
      if (Object.keys(status).length === 0) this.statuses.delete(id);
      else {
        this.statuses.set(id, {
          fill: status.fill,
          shape: status.shape,
          text: status.text,
          at: retained ? null : at,
          retained: retained || undefined
        });
      }
      return;
    }
    if (topic === 'debug' && data) {
      const d = asRecord(data);
      this.ring.push({
        kind: d.level ? (LEVELS[Number(d.level)] ?? 'log') : 'debug',
        at: typeof d.timestamp === 'number' ? d.timestamp : at,
        id: typeof d.id === 'string' ? d.id : undefined,
        alias: typeof d._alias === 'string' ? d._alias : undefined,
        flow:
          typeof d.path === 'string'
            ? d.path.split('/')[0]
            : typeof d.z === 'string'
              ? d.z
              : undefined,
        path: d.path,
        name: d.name || undefined,
        type: d.type,
        topic: d.topic,
        property: d.property,
        format: d.format,
        msg: d.msg
      });
      return;
    }
    if (topic.startsWith('notification/')) {
      const event = topic.slice(13);
      if (event === 'runtime-deploy') this.lastDeployAt = retained ? this.lastDeployAt : at;
      if (event === 'runtime-state') this.runtimeState = data;
      if (!retained) this.ring.push({ kind: 'runtime', at, event, data });
    }
  }

  state(): { connected: boolean; since: string | undefined; reconnects: number | undefined } {
    return {
      connected: this.connected,
      since: iso(this.since),
      reconnects: this.reconnects || undefined
    };
  }
}
