// Node-RED Admin API client. Only the endpoints this server needs, and deliberately none that
// install modules, stop the runtime, delete context or do a full deploy.
import { errorMessage, NodeRedHttpError, NodeRedUnreachableError, ToolError } from './errors.ts';
import { asArray, asRecord, isPlainObject, type JsonObject } from './values.ts';

/** One entry of the flat flow array: a tab, subflow, group, node or config node. */
export interface FlowObject extends JsonObject {
  id: string;
  type: string;
  /** The tab or subflow the object sits in; absent or empty for tabs, subflows and config nodes. */
  z?: string;
}

export interface Flows {
  rev: string;
  flows: FlowObject[];
}

/** A node set from `GET /nodes`: one file of a module, with the types it registers. */
export interface NodeSet {
  module: string;
  name: string;
  version?: string;
  types: string[];
  enabled: boolean;
  err?: string;
}

export function isFlowObject(value: unknown): value is FlowObject {
  return (
    isPlainObject(value) &&
    typeof value.id === 'string' &&
    typeof value.type === 'string' &&
    (value.z === undefined || typeof value.z === 'string')
  );
}

export interface NodeRedClient {
  /** `{rev, flows}`; never includes credentials. */
  getFlows(): Promise<Flows>;
  /** A "modified flows" deploy: Node-RED restarts only what changed and what is wired to it. */
  deployFlows(rev: string, flows: FlowObject[]): Promise<{ rev?: string }>;
  getNodes(): Promise<NodeSet[]>;
  getSettings(): Promise<unknown>;
  getDiagnostics(): Promise<unknown>;
  getFlowsState(): Promise<JsonObject>;
  getContext(scope: string, id?: string, key?: string, store?: string): Promise<unknown>;
  setDebugState(id: string, enabled: boolean): Promise<unknown>;
  inject(id: string): Promise<unknown>;
}

export function createClient({
  baseUrl,
  token,
  timeoutMs,
  fetchImpl = globalThis.fetch
}: {
  baseUrl: string;
  token: string | undefined;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): NodeRedClient {
  const root = baseUrl.replace(/\/+$/, '');
  const enc = encodeURIComponent;

  async function request(
    method: string,
    path: string,
    { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}
  ): Promise<unknown> {
    const h: Record<string, string> = {
      'Node-RED-API-Version': 'v2',
      Accept: 'application/json',
      ...headers
    };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload: string | undefined;
    if (body !== undefined) {
      h['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await fetchImpl(root + path, {
        method,
        headers: h,
        body: payload,
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (err) {
      const code = asRecord(err instanceof Error ? err.cause : undefined).code;
      throw new NodeRedUnreachableError(
        `Node-RED did not answer ${method} ${path}: ${typeof code === 'string' ? code : errorMessage(err)}`
      );
    }
    const text = await res.text();
    let parsed: unknown = text;
    if (text && (res.headers.get('content-type') ?? '').includes('json')) {
      try {
        parsed = JSON.parse(text);
      } catch {
        // keep the text
      }
    }
    if (!res.ok) {
      const fields = asRecord(parsed);
      const detail = isPlainObject(parsed) ? (fields.message ?? fields.code ?? text) : text;
      throw new NodeRedHttpError(
        res.status,
        `Node-RED answered ${method} ${path} with ${res.status}: ${String(detail).slice(0, 300)}`
      );
    }
    return text ? parsed : null;
  }

  return {
    async getFlows() {
      const body = asRecord(await request('GET', '/flows'));
      const flows = asArray(body.flows);
      // A write sends back the whole array, so an object this server cannot identify is refused
      // rather than dropped or guessed at: dropping it would delete it on the next deploy.
      const unreadable = flows.findIndex(entry => !isFlowObject(entry));
      if (unreadable !== -1 || !flows.every(isFlowObject)) {
        throw new ToolError(
          `flow object ${unreadable} has no string id or type, or a z that is not a string; fix it in the editor, then call again`
        );
      }
      if (typeof body.rev !== 'string') {
        throw new ToolError(
          'Node-RED answered GET /flows without a rev; this server cannot deploy safely without one'
        );
      }
      return { rev: body.rev, flows };
    },
    async deployFlows(rev, flows) {
      const body = asRecord(
        await request('POST', '/flows', {
          body: { rev, flows },
          headers: { 'Node-RED-Deployment-Type': 'flows' }
        })
      );
      return typeof body.rev === 'string' ? { rev: body.rev } : {};
    },
    async getNodes() {
      return asArray(await request('GET', '/nodes')).map(entry => {
        const set = asRecord(entry);
        return {
          module: String(set.module),
          name: String(set.name),
          version: typeof set.version === 'string' ? set.version : undefined,
          types: asArray(set.types).filter(type => typeof type === 'string'),
          enabled: set.enabled !== false,
          err:
            set.err === undefined || set.err === null || set.err === ''
              ? undefined
              : String(set.err)
        };
      });
    },
    getSettings: () => request('GET', '/settings'),
    getDiagnostics: () => request('GET', '/diagnostics'),
    getFlowsState: async () => asRecord(await request('GET', '/flows/state')),
    getContext: (scope, id, key, store) => {
      let path = `/context/${scope}`;
      if (scope !== 'global') path += `/${enc(id ?? '')}`;
      if (key) path += `/${enc(key)}`;
      if (store) path += `?store=${enc(store)}`;
      return request('GET', path);
    },
    setDebugState: (id, enabled) =>
      request('POST', `/debug/${enc(id)}/${enabled ? 'enable' : 'disable'}`),
    inject: id => request('POST', `/inject/${enc(id)}`)
  };
}
