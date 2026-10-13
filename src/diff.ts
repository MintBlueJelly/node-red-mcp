// What a "modified flows" deploy changes, computed the way Node-RED does it. This follows
// `diffConfigs` and `diffNodes` in `@node-red/runtime/lib/flows/util.js` (Node-RED, Apache License
// 2.0) step by step, and `test/diff.test.ts` checks it against that function over generated
// changes. Keep the plain objects: Node-RED looks ids up with `changed[node[prop]]`, so a
// one-element array matches its element, and the result depends on that coercion.
import type { FlowObject } from './nodered.ts';
import { asArray, isPlainObject } from './values.ts';

// Node-RED's `changed` also holds `true` for the members of a changed group, and its `removed` an
// undefined entry for a stand-in tab, which still counts as a key.
type Marks = Record<string, FlowObject | true | undefined>;

export interface Diff {
  added: string[];
  changed: string[];
  removed: string[];
  rewired: string[];
  linked: string[];
  flowChanged: string[];
  globalConfigChanged: boolean;
}

// Node-RED walks `wires` and each port with index loops over `.length`, so a string port counts
// its characters as targets, and anything without a length has none.
function indexed(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return typeof value === 'string' ? value.split('') : [];
}

// The property key a plain-object lookup uses for a value: what `obj[value]` coerces it to.
const key = (value: unknown): string => String(value);

const has = (obj: object, id: string): boolean => Object.hasOwn(obj, id);

function compareObjects(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => compareObjects(v, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(k => compareObjects(a[k], b[k]));
}

function diffNodes(oldNode: FlowObject | undefined, newNode: FlowObject): boolean {
  if (oldNode == null) return true;
  const keyFilter = (p: string) => p !== 'x' && p !== 'y' && p !== 'wires';
  const groupKeyFilter = (p: string) =>
    keyFilter(p) && p !== 'nodes' && p !== 'style' && p !== 'w' && p !== 'h';
  const oldKeys = Object.keys(oldNode).filter(
    oldNode.type === 'group' ? groupKeyFilter : keyFilter
  );
  const newKeys = Object.keys(newNode).filter(
    newNode.type === 'group' ? groupKeyFilter : keyFilter
  );
  if (oldKeys.length !== newKeys.length) return true;
  return newKeys.some(p => !compareObjects(oldNode[p], newNode[p]));
}

// The parts of `parseConfig` the diff reads. A node whose container does not exist gets a stand-in
// tab, as Node-RED gives it one.
function parse(config: readonly FlowObject[]): {
  allNodes: Record<string, FlowObject>;
  flows: Record<string, FlowObject>;
} {
  const allNodes: Record<string, FlowObject> = {};
  const flows: Record<string, FlowObject> = {};
  const subflows: Record<string, FlowObject> = {};
  for (const n of config) {
    allNodes[n.id] = structuredClone(n);
    if (n.type === 'tab') flows[n.id] = n;
    else if (n.type === 'subflow') subflows[n.id] = n;
  }
  for (const n of config) {
    if (
      n.type !== 'subflow' &&
      n.type !== 'tab' &&
      n.type !== 'group' &&
      n.z &&
      !subflows[n.z] &&
      !flows[n.z]
    ) {
      flows[n.z] = { type: 'tab', id: n.z };
    }
  }
  return { allNodes, flows };
}

export function diffFlows(before: readonly FlowObject[], after: readonly FlowObject[]): Diff {
  const oldConfig = parse(before);
  const newConfig = parse(after);
  const changedSubflows: Record<string, FlowObject> = {};
  const added: Marks = {};
  const removed: Marks = {};
  const changed: Marks = {};
  const flowChanged: Marks = {};
  const wiringChanged: Marks = {};
  let globalConfigChanged = false;
  const linkMap: Record<string, string[]> = {};
  const linksOf = (id: string): string[] => {
    const links = linkMap[id] ?? [];
    linkMap[id] = links;
    return links;
  };
  const allNestedGroups: FlowObject[] = [];

  for (const id in oldConfig.flows) {
    if (!has(newConfig.flows, id)) removed[id] = oldConfig.allNodes[id];
  }
  for (const id in oldConfig.flows) {
    if (has(newConfig.flows, id)) {
      const was = oldConfig.flows[id]?.disabled || false;
      const is = newConfig.flows[id]?.disabled || false;
      if (was !== is) {
        if (was) added[id] = oldConfig.allNodes[id];
        else removed[id] = oldConfig.allNodes[id];
      }
    }
  }

  const markContainer = (node: FlowObject, set: Marks | null) => {
    const z = key(node.z);
    const container = newConfig.allNodes[z];
    if (!container) return;
    changed[z] = container;
    if (container.type === 'subflow') {
      changedSubflows[z] = container;
      if (set) delete set[node.id];
    }
  };

  for (const id in oldConfig.allNodes) {
    const node = oldConfig.allNodes[id];
    if (node === undefined) continue;
    if (node.type !== 'tab') {
      if (node.wires) {
        const links = linksOf(node.id);
        for (const port of indexed(node.wires)) {
          for (const target of indexed(port)) {
            links.push(key(target));
            const nn = oldConfig.allNodes[key(target)];
            if (nn) linksOf(nn.id).push(node.id);
          }
        }
      }
      if (removed[key(node.z)] || !has(newConfig.allNodes, id)) {
        removed[id] = node;
        if (!removed[key(node.z)] && newConfig.allNodes[key(node.z)]) markContainer(node, null);
      } else if (added[key(node.z)]) {
        added[id] = node;
      } else {
        const next = newConfig.allNodes[id];
        if (next === undefined) continue;
        if (!node.d && next.d) removed[id] = node;
        if (diffNodes(node, next) || next.credentials) {
          changed[id] = next;
          if (next.type === 'subflow') changedSubflows[id] = next;
          markContainer(next, changed);
          if (next.type === 'global-config') globalConfigChanged = true;
        }
        if (!compareObjects(node.wires, next.wires)) {
          wiringChanged[id] = next;
          markContainer(next, wiringChanged);
        }
      }
    } else if (!removed[id]) {
      const next = newConfig.allNodes[id];
      if (JSON.stringify(node.env) !== JSON.stringify(next?.env)) flowChanged[id] = next;
    }
  }

  for (const id in newConfig.allNodes) {
    const node = newConfig.allNodes[id];
    if (node === undefined) continue;
    if (node.type === 'group') {
      if (node.g) allNestedGroups.push(node);
      if (changed[node.id] && node.nodes) {
        for (const nid of asArray(node.nodes)) {
          if (!changed[key(nid)]) changed[key(nid)] = true;
        }
      }
    }
    if (node.wires) {
      const links = linksOf(node.id);
      for (const port of indexed(node.wires)) {
        for (const target of indexed(port)) {
          if (!links.includes(key(target))) links.push(key(target));
          const nn = newConfig.allNodes[key(target)];
          if (nn) {
            const back = linksOf(nn.id);
            if (!back.includes(node.id)) back.push(node.id);
          }
        }
      }
    }
    if (!has(oldConfig.allNodes, id)) {
      added[id] = node;
      markContainer(node, added);
    }
  }

  // References to changed or removed nodes, repeated until nothing more changes.
  let madeChange: boolean;
  do {
    madeChange = false;
    for (const id in newConfig.allNodes) {
      const node = newConfig.allNodes[id];
      if (node === undefined) continue;
      for (const prop in node) {
        if (!has(node, prop) || prop === 'z' || prop === 'id' || prop === 'wires') continue;
        const changeOrigin = changed[key(node[prop])];
        if (!(changeOrigin || removed[key(node[prop])]) || changed[node.id]) continue;
        if (
          changeOrigin &&
          changeOrigin !== true &&
          prop === 'g' &&
          changeOrigin.type === 'group'
        ) {
          const oldNode = oldConfig.allNodes[node.id];
          if (oldNode && node.g === oldNode.g) continue;
        }
        madeChange = true;
        changed[node.id] = node;
        const z = key(node.z);
        const container = newConfig.allNodes[z];
        if (container) {
          changed[z] = container;
          if (container.type === 'subflow') changedSubflows[z] = container;
        }
      }
    }
  } while (madeChange);

  // Nodes on a subflow template never run; the changed subflow stands for them.
  for (const id in newConfig.allNodes) {
    const node = newConfig.allNodes[id];
    if (node === undefined) continue;
    if (newConfig.allNodes[key(node.z)]?.type === 'subflow') delete changed[node.id];
  }

  do {
    madeChange = false;
    for (const group of allNestedGroups) {
      if (!changed[group.id] && group.g && changed[key(group.g)]) {
        changed[group.id] = true;
        madeChange = true;
      }
      if (changed[group.id] && group.nodes) {
        for (const nid of asArray(group.nodes)) {
          if (!changed[key(nid)]) {
            changed[key(nid)] = true;
            madeChange = true;
          }
        }
      }
    }
  } while (madeChange);

  // Instances of changed subflows; an instance inside another subflow changes that subflow in turn.
  const stack = Object.keys(changedSubflows);
  for (let subflowId = stack.pop(); subflowId !== undefined; subflowId = stack.pop()) {
    for (const id in newConfig.allNodes) {
      const node = newConfig.allNodes[id];
      if (node === undefined) continue;
      if (node.type !== `subflow:${subflowId}` || changed[node.id]) continue;
      changed[node.id] = node;
      const z = key(node.z);
      const container = newConfig.allNodes[z];
      if (!changed[z] && container) {
        changed[z] = container;
        if (container.type === 'subflow') {
          stack.push(z);
          delete changed[node.id];
        }
      }
    }
  }

  const diff: Diff = {
    added: Object.keys(added),
    changed: Object.keys(changed),
    removed: Object.keys(removed),
    rewired: Object.keys(wiringChanged),
    linked: [],
    flowChanged: Object.keys(flowChanged),
    globalConfigChanged
  };
  let modified = [...diff.added, ...diff.changed, ...diff.removed, ...diff.rewired];
  const visited: Record<string, boolean> = {};
  for (let node = modified.pop(); node !== undefined; node = modified.pop()) {
    if (visited[node]) continue;
    visited[node] = true;
    const links = linkMap[node];
    if (links) {
      if (!changed[node] && !added[node] && !removed[node] && !wiringChanged[node]) {
        diff.linked.push(node);
      }
      modified = modified.concat(links);
    }
  }
  return diff;
}

/**
 * The nodes a `flows`-type deploy stops or starts, grouped by the flow they run in, as `stop` and
 * `start` in `@node-red/runtime/lib/flows/index.js` apply a diff: every node of a tab that is added,
 * removed or whose env changed, otherwise the changed, removed, linked, rewired and added nodes.
 * Only running nodes count: nodes on enabled tabs, and global config nodes. A subflow instance counts
 * as one node; its inner nodes restart with it.
 */
export function deployScope(
  before: readonly FlowObject[],
  after: readonly FlowObject[]
): { fullRestart: boolean; flows: Map<string, Set<string>> } {
  const diff = diffFlows(before, after);
  const oldById = new Map(before.map(o => [o.id, o]));
  const newById = new Map(after.map(o => [o.id, o]));
  const wholeTabs = new Set([...diff.flowChanged, ...diff.added, ...diff.removed]);
  const touched = new Set([
    ...diff.changed,
    ...diff.removed,
    ...diff.linked,
    ...diff.rewired,
    ...diff.added
  ]);
  const runningTab = (byId: Map<string, FlowObject>, z: string | undefined): z is string => {
    const tab = z === undefined ? undefined : byId.get(z);
    return tab?.type === 'tab' && !tab.disabled;
  };
  const isGlobalConfig = (o: FlowObject) => !o.z && !['tab', 'subflow', 'group'].includes(o.type);
  const scope = new Map<string, Set<string>>();
  const count = (flow: string, id: string) => {
    const ids = scope.get(flow) ?? new Set<string>();
    ids.add(id);
    scope.set(flow, ids);
  };
  for (const byId of [oldById, newById]) {
    for (const obj of byId.values()) {
      if (obj.type === 'tab' || obj.type === 'subflow' || obj.d) continue;
      if (isGlobalConfig(obj)) {
        if (touched.has(obj.id)) count('global', obj.id);
        continue;
      }
      if (!runningTab(byId, obj.z) || obj.type === 'group') continue;
      if (wholeTabs.has(obj.z) || touched.has(obj.id)) count(obj.z, obj.id);
    }
  }
  return { fullRestart: diff.globalConfigChanged, flows: scope };
}
