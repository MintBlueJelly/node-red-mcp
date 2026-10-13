// The one write path. Every change is computed against a fresh `GET /flows`, checked, and deployed
// as a "modified flows" deploy with Node-RED's own `rev` guard, so tab order and every key outside
// the target survive and Node-RED restarts no more than the editor's own deploy would.
import { NodeRedHttpError, ToolError } from './errors.ts';
import {
  assertOnlyContainerChanged,
  canonical,
  containerObjects,
  describeScope,
  etagOf,
  type FlowIndex,
  indexFlows,
  insertTab,
  newId,
  type Restart,
  removeContainer,
  replaceContainer,
  SUBFLOW_KEYS,
  TAB_KEYS
} from './flows.ts';
import type { Log } from './log.ts';
import type { FlowObject, NodeRedClient } from './nodered.ts';
import { compareIssues, type Issue, installedTypesFrom, validateFlows } from './validate.ts';
import { isPlainObject, type JsonObject } from './values.ts';

const MAX_WARNINGS = 15;

/** A planned change: the whole flow array after it, and what it touches. */
export interface Plan {
  target: string;
  /** The etag of the target as it is now; absent for a new tab. */
  currentEtag?: string;
  unchanged: boolean;
  next: FlowObject[];
  touched: Set<string>;
  started?: boolean;
  result?: 'deleted';
  linkedFrom?: Array<{ id: string; type: string; name: unknown; flow: string | undefined }>;
}

/** A delete whose target is already gone. */
export interface Gone {
  target: string;
  gone: true;
}

/** A tab as `create_flow`, `update_flow` and `validate_flow` take it. */
export interface TabInput extends JsonObject {
  nodes?: unknown;
}

function normalizeMembers(
  nodes: unknown,
  containerId: string,
  current: readonly FlowObject[],
  index: FlowIndex
): FlowObject[] {
  if (!Array.isArray(nodes)) throw new ToolError('nodes must be an array of node objects');
  const old = new Map(current.map(o => [o.id, o]));
  const given = new Set<string>();
  return nodes.map((node: unknown, i) => {
    if (!isPlainObject(node)) throw new ToolError(`nodes[${i}] is not an object`);
    if (node.credentials !== undefined) {
      throw new ToolError(
        `nodes[${i}] carries credentials; this server never writes credentials — set them in the editor`
      );
    }
    const { type } = node;
    if (typeof type !== 'string' || !type) throw new ToolError(`nodes[${i}] has no type`);
    if (type === 'tab' || type === 'subflow') {
      throw new ToolError(`nodes[${i}] is a ${type}; a flow cannot contain one`);
    }
    const id = node.id === undefined ? newId() : node.id;
    if (typeof id !== 'string' || !id) throw new ToolError(`nodes[${i}] has an invalid id`);
    // Two entries with one id would leave only one in place, and the other would vanish silently.
    if (given.has(id)) throw new ToolError(`id ${id} appears more than once in nodes`);
    given.add(id);
    const z = node.z === undefined ? containerId : node.z;
    if (z !== containerId)
      throw new ToolError(`node ${id} has z "${z}", but it belongs to ${containerId}`);
    const elsewhere = index.byId.get(id);
    if (elsewhere && elsewhere.z !== containerId && elsewhere.id !== containerId) {
      throw new ToolError(
        `id ${id} is already used by a ${elsewhere.type} in ${elsewhere.z ?? 'the global scope'}`
      );
    }
    const out: FlowObject = { ...node, id, type, z };
    const before = old.get(id);
    if (before) {
      for (const k of ['x', 'y']) {
        if (out[k] === undefined && before[k] !== undefined) out[k] = before[k];
      }
    }
    return out;
  });
}

function pickKeys(input: JsonObject, allowed: readonly string[], what: string): JsonObject {
  const extra = Object.keys(input).filter(k => !allowed.includes(k));
  if (extra.length) {
    throw new ToolError(
      `${what} cannot change ${extra.join(', ')}; allowed: ${allowed.join(', ')}`
    );
  }
  return input;
}

/** Builders: each takes the current flows and returns the change, or a refusal. Pure. */
export const plans = {
  updateTab(flows: FlowObject[], { id, flow }: { id: string; flow: TabInput }): Plan {
    const index = indexFlows(flows);
    const tab = index.byId.get(id);
    if (!tab) throw new ToolError(`no flow with id ${id}; list_flows shows the ids`);
    if (tab.type === 'subflow' || (!tab.z && tab.type !== 'tab')) {
      throw new ToolError(`${id} is a ${tab.type}; use update_global`);
    }
    if (tab.type !== 'tab') {
      throw new ToolError(`${id} is a node, not a flow; update the flow it belongs to (${tab.z})`);
    }
    if (tab.locked)
      throw new ToolError(`flow "${tab.label}" is locked in the editor; unlock it there first`);
    const { nodes, ...tabInput } = flow;
    pickKeys(tabInput, TAB_KEYS, 'update_flow');
    const current = containerObjects(index, id) ?? [tab];
    const nextTab: FlowObject = { ...tab, ...tabInput };
    const members =
      nodes === undefined ? current.slice(1) : normalizeMembers(nodes, id, current.slice(1), index);
    const nextObjects = [nextTab, ...members];
    return {
      target: id,
      currentEtag: etagOf(current),
      unchanged: canonical(nextObjects) === canonical(current),
      next: replaceContainer(flows, id, nextObjects),
      touched: new Set([...current, ...nextObjects].map(o => o.id)),
      started: Boolean(tab.disabled) && !nextTab.disabled
    };
  },

  createTab(flows: FlowObject[], { flow }: { flow: TabInput }): Plan {
    const index = indexFlows(flows);
    const { nodes = [], ...tabInput } = flow;
    pickKeys(tabInput, TAB_KEYS, 'create_flow');
    const { label } = tabInput;
    if (typeof label !== 'string' || !label.trim()) throw new ToolError('a new flow needs a label');
    const existing = index.tabs.find(t => t.label === label);
    if (existing)
      throw new ToolError(`a flow labelled "${label}" already exists`, { id: existing.id });
    const tab: FlowObject = {
      id: newId(),
      type: 'tab',
      label,
      disabled: Boolean(tabInput.disabled),
      info: tabInput.info ?? '',
      env: tabInput.env ?? []
    };
    const members = normalizeMembers(nodes, tab.id, [], index);
    return {
      target: tab.id,
      unchanged: false,
      next: insertTab(flows, tab, members),
      touched: new Set([tab.id, ...members.map(m => m.id)]),
      started: !tab.disabled
    };
  },

  deleteTab(flows: FlowObject[], { id }: { id: string }): Plan | Gone {
    const index = indexFlows(flows);
    const tab = index.byId.get(id);
    if (!tab) return { target: id, gone: true };
    if (tab.type !== 'tab') throw new ToolError(`${id} is a ${tab.type}, not a flow`);
    if (tab.locked)
      throw new ToolError(`flow "${tab.label}" is locked in the editor; unlock it there first`);
    if (!tab.disabled) {
      throw new ToolError(
        `flow "${tab.label}" is running; disable it with update_flow first, then delete it`
      );
    }
    const current = containerObjects(index, id) ?? [tab];
    const ownIds = new Set(current.map(o => o.id));
    const linkedFrom = flows
      .filter(
        o =>
          !ownIds.has(o.id) &&
          Array.isArray(o.links) &&
          o.links.some(l => typeof l === 'string' && ownIds.has(l))
      )
      .map(o => ({ id: o.id, type: o.type, name: o.name || undefined, flow: o.z }));
    return {
      target: id,
      currentEtag: etagOf(current),
      unchanged: false,
      next: removeContainer(flows, id),
      touched: ownIds,
      result: 'deleted',
      linkedFrom
    };
  },

  updateGlobal(
    flows: FlowObject[],
    {
      id,
      subflow,
      nodes,
      node
    }: {
      id: string;
      subflow?: JsonObject | undefined;
      nodes?: unknown;
      node?: JsonObject | undefined;
    }
  ): Plan {
    const index = indexFlows(flows);
    const target = index.byId.get(id);
    if (!target)
      throw new ToolError(`no subflow or config node with id ${id}; get_flow("global") lists them`);
    if (target.type === 'tab') throw new ToolError(`${id} is a flow; use update_flow`);
    if (target.type === 'global-config') {
      throw new ToolError(
        'the global-config node holds global environment variables, and changing it restarts every flow; change it in the editor'
      );
    }
    if (target.type === 'subflow') {
      if (node !== undefined)
        throw new ToolError('for a subflow, pass subflow and/or nodes, not node');
      const current = containerObjects(index, id) ?? [target];
      const def: FlowObject = {
        ...target,
        ...pickKeys(subflow ?? {}, SUBFLOW_KEYS, 'update_global on a subflow')
      };
      const members =
        nodes === undefined
          ? current.slice(1)
          : normalizeMembers(nodes, id, current.slice(1), index);
      const nextObjects = [def, ...members];
      return {
        target: id,
        currentEtag: etagOf(current),
        unchanged: canonical(nextObjects) === canonical(current),
        next: replaceContainer(flows, id, nextObjects),
        touched: new Set([...current, ...nextObjects].map(o => o.id))
      };
    }
    if (target.z)
      throw new ToolError(`${id} belongs to flow ${target.z}; change it with update_flow`);
    if (subflow !== undefined || nodes !== undefined)
      throw new ToolError('for a config node, pass node only');
    if (!isPlainObject(node)) throw new ToolError('pass node: the complete config node object');
    if (node.credentials !== undefined) {
      throw new ToolError('this server never writes credentials; set them in the editor');
    }
    if ((node.id ?? id) !== id || (node.type ?? target.type) !== target.type) {
      throw new ToolError('a config node keeps its id and type');
    }
    if (node.z !== undefined) throw new ToolError('a global config node has no z');
    const next: FlowObject = { ...node, id, type: target.type };
    return {
      target: id,
      currentEtag: etagOf([target]),
      unchanged: canonical(next) === canonical(target),
      next: flows.map(o => (o.id === id ? next : o)),
      touched: new Set([id])
    };
  }
};

export interface Checked {
  errors: Issue[];
  warnings: Issue[];
  moreWarnings: number | undefined;
  scope: { fullRestart: true | undefined; restarts: Restart[] };
  fullRestart: true | undefined;
}

/** Validates and scopes a planned change without deploying it. */
export async function check(
  client: NodeRedClient,
  flows: FlowObject[],
  plan: Plan
): Promise<Checked> {
  const types = installedTypesFrom(await client.getNodes());
  const issues = compareIssues(validateFlows(flows, types), validateFlows(plan.next, types));
  const relevant = issues.warnings.filter(
    w => !w.preexisting || (w.id !== undefined && plan.touched.has(w.id))
  );
  const scope = describeScope(flows, plan.next);
  return {
    errors: issues.errors,
    warnings: relevant.slice(0, MAX_WARNINGS),
    moreWarnings: relevant.length > MAX_WARNINGS ? relevant.length - MAX_WARNINGS : undefined,
    scope,
    fullRestart: scope.fullRestart
  };
}

export type Write = (
  build: (flows: FlowObject[]) => Plan | Gone,
  options?: { etag?: string }
) => Promise<JsonObject>;

export function createWriter({
  client,
  log = () => {}
}: {
  client: NodeRedClient;
  log?: Log;
}): Write {
  let chain: Promise<unknown> = Promise.resolve();
  const serialize = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  type Attempt =
    | { done: JsonObject }
    | { done?: undefined; rev: string; flows: FlowObject[]; plan: Plan; checked: Checked };

  async function attempt(
    build: (flows: FlowObject[]) => Plan | Gone,
    etag: string | undefined
  ): Promise<Attempt> {
    const { rev, flows } = await client.getFlows();
    const plan = build(flows);
    if ('gone' in plan) return { done: { result: 'already_deleted', flow: plan.target } };
    if (plan.unchanged)
      return { done: { result: 'no_op', flow: plan.target, etag: plan.currentEtag } };
    if (etag !== undefined && plan.currentEtag !== etag) {
      // No current etag in the refusal: a client would resend its stale nodes with it and delete
      // what the other person added.
      throw new ToolError(
        'the flow changed since you read it; call get_flow again and apply your change to what it returns'
      );
    }
    assertOnlyContainerChanged(flows, plan.next, plan.touched);
    const checked = await check(client, flows, plan);
    if (checked.errors.length) {
      throw new ToolError('refused: the change would introduce these problems', {
        errors: checked.errors
      });
    }
    if (checked.fullRestart) throw new ToolError('refused: the change would restart every flow');
    return { rev, flows, plan, checked };
  }

  return (build, { etag } = {}) =>
    serialize(async () => {
      let prepared = await attempt(build, etag);
      if (prepared.done) return prepared.done;
      let deployed: { rev?: string };
      try {
        deployed = await client.deployFlows(prepared.rev, prepared.plan.next);
      } catch (err) {
        if (!(err instanceof NodeRedHttpError) || err.status !== 409) throw err;
        // Someone else deployed in between. Retry once on the new flows: the etag still
        // guards the target, so the retry only succeeds if they did not touch it.
        log('write', { conflict: 'rev', target: prepared.plan.target });
        prepared = await attempt(build, etag ?? prepared.plan.currentEtag);
        if (prepared.done) return prepared.done;
        deployed = await client.deployFlows(prepared.rev, prepared.plan.next);
      }
      const { plan, checked } = prepared;
      const objects = containerObjects(indexFlows(plan.next), plan.target);
      return {
        result: plan.result ?? 'deployed',
        flow: plan.target,
        etag: objects ? etagOf(objects) : undefined,
        rev: deployed.rev,
        started: plan.started || undefined,
        restarts: checked.scope.restarts,
        linkedFrom: plan.linkedFrom?.length ? plan.linkedFrom : undefined,
        warnings: checked.warnings.length ? checked.warnings : undefined,
        moreWarnings: checked.moreWarnings
      };
    });
}
