import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertOnlyContainerChanged,
  canonical,
  describeScope,
  etagOf,
  indexFlows,
  insertTab,
  removeContainer,
  replaceContainer,
  resolveStatus,
  searchNodes,
  summarize
} from '../src/flows.ts';
import type { FlowObject } from '../src/nodered.ts';
import { storedFixture } from './fixture.ts';

const ids = (flows: FlowObject[]) => flows.map(o => o.id);
const tabOrder = (flows: FlowObject[]) => flows.filter(o => o.type === 'tab').map(o => o.id);
const edit = (flows: FlowObject[], id: string, patch: Record<string, unknown>) =>
  flows.map(o => (o.id === id ? { ...o, ...patch } : o));
const pick = (r: ReturnType<typeof resolveStatus>) => ({
  node: r.node?.id,
  tab: r.tab,
  instance: r.instance,
  stale: r.stale
});

describe('canonical and etag', () => {
  it('ignores key order', () => {
    assert.equal(canonical({ a: 1, b: { c: 2, d: 3 } }), canonical({ b: { d: 3, c: 2 }, a: 1 }));
    assert.equal(
      etagOf([{ id: 'n', type: 't', a: 1, b: 2 }]),
      etagOf([{ b: 2, a: 1, type: 't', id: 'n' }])
    );
  });
  it('changes with any value', () => {
    assert.notEqual(etagOf([{ id: 'n', type: 't', a: 1 }]), etagOf([{ id: 'n', type: 't', a: 2 }]));
  });
});

describe('replaceContainer', () => {
  it('keeps every position and every object outside the container', () => {
    const flows = storedFixture();
    const index = indexFlows(flows);
    const members = index
      .membersOf('A')
      .map(n => (n.id === 'A_dbg' ? { ...n, name: 'renamed' } : n));
    const next = replaceContainer(flows, 'A', [
      { ...index.byId.get('A')!, info: 'new' },
      ...members
    ]);
    assert.deepEqual(ids(next), ids(flows));
    assert.deepEqual(tabOrder(next), tabOrder(flows));
    assertOnlyContainerChanged(flows, next, new Set(['A', ...members.map(m => m.id)]));
  });
  it('drops removed members and puts new ones after the last member', () => {
    const flows = storedFixture();
    const index = indexFlows(flows);
    const members = index.membersOf('A').filter(n => n.id !== 'A_alone');
    const next = replaceContainer(flows, 'A', [
      index.byId.get('A')!,
      ...members,
      { id: 'A_new', type: 'comment', z: 'A' }
    ]);
    assert.ok(!ids(next).includes('A_alone'));
    assert.equal(ids(next).indexOf('A_new'), ids(next).indexOf('A_grp') + 1);
  });
  it('the invariant check catches a change outside the target', () => {
    const flows = storedFixture();
    assert.throws(
      () =>
        assertOnlyContainerChanged(flows, edit(flows, 'B_alone', { name: 'x' }), new Set(['A'])),
      /outside its target/
    );
  });
});

describe('insertTab and removeContainer', () => {
  it('opens a new tab last and removes a tab with its nodes', () => {
    const flows = storedFixture();
    const next = insertTab(flows, { id: 'N', type: 'tab', label: 'N' }, [
      { id: 'N1', type: 'comment', z: 'N' }
    ]);
    assert.deepEqual(tabOrder(next), [...tabOrder(flows), 'N']);
    const back = removeContainer(next, 'N');
    assert.deepEqual(back, flows);
  });
});

describe('describeScope', () => {
  const flows = storedFixture();
  const scopeOf = (after: FlowObject[]) =>
    describeScope(flows, after).restarts.map(r => [r.flow, r.nodes]);
  it('a changed node restarts itself and everything wired to it, transitively', () => {
    assert.deepEqual(describeScope(flows, edit(flows, 'A_dbg', { name: 'x' })).restarts, [
      { flow: 'A', label: 'Tab A', nodes: 6 }
    ]);
  });
  it('a move, a tab label or a tab description restarts nothing', () => {
    assert.deepEqual(scopeOf(edit(flows, 'A_alone', { x: 999, y: 1 })), []);
    assert.deepEqual(scopeOf(edit(flows, 'A', { info: 'x', label: 'y' })), []);
  });
  it('a tab env change or an enabled tab restarts the whole tab', () => {
    assert.deepEqual(scopeOf(edit(flows, 'A', { env: [] })), [['A', 7]]);
    assert.deepEqual(scopeOf(edit(flows, 'D', { disabled: false })), [['D', 1]]);
  });
  it('a subflow change restarts its instances', () => {
    assert.deepEqual(scopeOf(edit(flows, 'sf1fn', { name: 'x' })), [['C', 1]]);
    assert.deepEqual(scopeOf(edit(flows, 'SF1', { info: 'x' })), [['C', 1]]);
  });
  it('a config node change restarts the config node, its users and their wired neighbours', () => {
    assert.deepEqual(
      describeScope(flows, edit(flows, 'px1', { url: 'http://other.invalid' })).restarts,
      [
        { flow: 'B', label: 'Tab B', nodes: 2 },
        { flow: 'global', label: 'global config nodes', nodes: 1 }
      ]
    );
  });
  it('a group change restarts its members', () => {
    assert.deepEqual(scopeOf(edit(flows, 'A_grp', { name: 'renamed' })), [['A', 1]]);
  });
  it('a global-config change is a full restart', () => {
    assert.equal(describeScope(flows, edit(flows, 'gc', { env: [] })).fullRestart, true);
  });
});

describe('summarize and searchNodes', () => {
  const flows = storedFixture();
  it('lists tabs in order with counts and problems', () => {
    const s = summarize(
      flows,
      new Map([
        ['A_env', { fill: 'red' }],
        ['B_http', { fill: 'green' }],
        ['C_sf-sf1fn', { fill: 'yellow' }],
        ['D_alone', { fill: 'red' }],
        ['deleted', { fill: 'red' }]
      ])
    );
    assert.deepEqual(
      s.tabs.map(t => t.id),
      ['A', 'B', 'C', 'D', 'E']
    );
    assert.equal(s.tabs[0]?.problems, 1);
    assert.equal(s.tabs[1]?.problems, undefined);
    assert.equal(s.tabs[2]?.problems, 1, 'a node inside a subflow instance counts for its tab');
    assert.equal(s.tabs[3]?.problems, undefined, 'a disabled tab has only leftovers');
    assert.equal(s.tabs[3]?.disabled, true);
    assert.equal(s.tabs[4]?.locked, true);
    assert.deepEqual(s.subflows, [
      { id: 'SF1', name: 'Sub 1', nodes: 1, instances: 1, info: undefined }
    ]);
  });
  it('resolves statuses and marks leftovers stale', () => {
    const index = indexFlows(flows);
    assert.deepEqual(
      pick(resolveStatus(index, 'sf1fn')),
      { node: 'sf1fn', tab: 'SF1', instance: undefined, stale: true },
      'a definition node never runs as itself'
    );
    assert.deepEqual(pick(resolveStatus(index, 'C_sf-sf1fn')), {
      node: 'sf1fn',
      tab: 'C',
      instance: 'C_sf',
      stale: false
    });
    assert.deepEqual(pick(resolveStatus(index, 'D_alone')), {
      node: 'D_alone',
      tab: 'D',
      instance: undefined,
      stale: true
    });
    assert.deepEqual(pick(resolveStatus(index, 'deleted')), {
      node: undefined,
      tab: undefined,
      instance: undefined,
      stale: true
    });
  });
  it('resolves a node inside nested subflow instances to the outer tab', () => {
    const nested = [
      ...flows,
      { id: 'SF0', type: 'subflow', name: 'outer', in: [], out: [] },
      { id: 'inner_i', type: 'subflow:SF1', z: 'SF0' },
      { id: 'outer_i', type: 'subflow:SF0', z: 'B' }
    ];
    assert.deepEqual(pick(resolveStatus(indexFlows(nested), 'outer_i-inner_i-sf1fn')), {
      node: 'sf1fn',
      tab: 'B',
      instance: 'outer_i/inner_i',
      stale: false
    });
  });
  it('finds by function code and caps', () => {
    const r = searchNodes(flows, { query: 'env.get', limit: 10 });
    assert.deepEqual(
      r.hits.map(h => [h.id, h.matched]),
      [['A_env', 'func']]
    );
    const capped = searchNodes(flows, { type: 'function', limit: 2 });
    assert.equal(capped.hits.length, 2);
    assert.equal(capped.truncated, true);
  });
});
