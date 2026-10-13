// Differential test: `diffFlows` against Node-RED's own `diffConfigs`, loaded from the pinned
// devDependency, over every change the generator below can make to two fixtures.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { deployScope, diffFlows } from '../src/diff.ts';
import type { FlowObject } from '../src/nodered.ts';
import { storedFixture } from './fixture.ts';
import { scopeFlows } from './scope-fixture.ts';

const require = createRequire(import.meta.url);
const nodeRed = require('@node-red/runtime/lib/flows/util.js');

function reference(before: FlowObject[], after: FlowObject[]) {
  return nodeRed.diffConfigs(
    nodeRed.parseConfig(structuredClone(before)),
    nodeRed.parseConfig(structuredClone(after))
  );
}

const FIELDS = ['added', 'changed', 'removed', 'rewired', 'linked', 'flowChanged'];
const normalize = (d: any) => ({
  ...Object.fromEntries(FIELDS.map(f => [f, [...d[f]].sort()])),
  globalConfigChanged: d.globalConfigChanged
});

function* mutations(flows: FlowObject[]): Generator<[string, FlowObject[]]> {
  const edit = (o: FlowObject, patch: Record<string, unknown>) =>
    flows.map(x => (x === o ? { ...x, ...patch } : x));
  for (const o of flows) {
    if (o.type === 'tab') {
      yield [`relabel tab ${o.id}`, edit(o, { label: `${String(o.label)}*`, info: 'changed' })];
      yield [
        `change env of tab ${o.id}`,
        edit(o, {
          env: [...((o.env as unknown[]) ?? []), { name: 'MUT', value: '1', type: 'str' }]
        })
      ];
      yield [`toggle tab ${o.id}`, edit(o, { disabled: !o.disabled })];
      yield [`delete tab ${o.id}`, flows.filter(x => x.id !== o.id && x.z !== o.id)];
      yield [
        `add a node to tab ${o.id}`,
        [
          ...flows,
          {
            id: `new-${o.id}`,
            type: 'function',
            z: o.id,
            name: 'n',
            func: '',
            outputs: 1,
            x: 1,
            y: 1,
            wires: [[]]
          }
        ]
      ];
    } else if (o.type === 'subflow') {
      yield [`change subflow ${o.id}`, edit(o, { info: 'changed' })];
      yield [
        `add a node to subflow ${o.id}`,
        [
          ...flows,
          {
            id: `new-${o.id}`,
            type: 'function',
            z: o.id,
            name: 'n',
            func: '',
            outputs: 1,
            x: 1,
            y: 1,
            wires: [[]]
          }
        ]
      ];
    } else {
      yield [`rename ${o.id}`, edit(o, { name: `${String(o.name ?? '')}*` })];
      yield [`move ${o.id}`, edit(o, { x: (Number(o.x) || 0) + 5, y: (Number(o.y) || 0) + 5 })];
      yield [`remove ${o.id}`, flows.filter(x => x.id !== o.id)];
      if (Array.isArray(o.wires))
        yield [`unwire ${o.id}`, edit(o, { wires: o.wires.map(() => []) })];
      if (o.z) yield [`disable node ${o.id}`, edit(o, { d: true })];
      if (o.type === 'group') yield [`empty group ${o.id}`, edit(o, { nodes: [] })];
    }
  }
}

describe('diffFlows matches Node-RED diffConfigs', () => {
  const fixtures: Array<[string, FlowObject[]]> = [
    ['shipped fixture', storedFixture()],
    ['scope fixture', scopeFlows()]
  ];
  for (const [name, fixture] of fixtures) {
    it(`on every generated change to the ${name}`, () => {
      let cases = 0;
      for (const [label, after] of mutations(fixture)) {
        assert.deepEqual(
          normalize(diffFlows(fixture, after)),
          normalize(reference(fixture, after)),
          label
        );
        cases += 1;
      }
      assert.ok(cases > 50, `only ${cases} cases`);
    });
  }
});

describe('diffFlows on malformed wiring', () => {
  // Node-RED walks wires with index loops, so a string port names one target per character. The
  // validator only warns about wiring that was already there, so such a flow can still be written.
  it('walks a string port character by character, as Node-RED does', () => {
    const before: FlowObject[] = [
      { id: 'T', type: 'tab', label: 'T' },
      { id: 'a', type: 'function', z: 'T', name: 'a', func: '', wires: [[]] },
      { id: 'X', type: 'debug', z: 'T', wires: ['a'] }
    ];
    const after = before.map(o => (o.id === 'a' ? { ...o, name: 'renamed' } : o));
    assert.deepEqual(normalize(diffFlows(before, after)), normalize(reference(before, after)));
    assert.deepEqual(diffFlows(before, after).linked, ['X']);
  });
});

describe('deployScope', () => {
  const flows = scopeFlows();
  const edit = (id: string, patch: Record<string, unknown>) =>
    flows.map(o => (o.id === id ? { ...o, ...patch } : o));
  const tabs = (before: FlowObject[], after: FlowObject[]) =>
    Object.fromEntries([...deployScope(before, after).flows].map(([k, v]) => [k, [...v].sort()]));

  it("a config node used by another config node restarts that one's users and their chain", () => {
    assert.deepEqual(tabs(flows, edit('T1', { name: 'x' })), {
      global: ['M1', 'T1'],
      TB: ['TB_chain', 'TB_in']
    });
  });
  it('the inner subflow of a nested pair restarts the outer instance and its chain', () => {
    assert.deepEqual(tabs(flows, edit('sfi_fn', { name: 'x' })), { TN: ['TN_chain', 'TN_sf'] });
  });
  it('a config node used only inside a subflow template restarts the instance and its chain', () => {
    assert.deepEqual(tabs(flows, edit('P1', { url: 'http://other.invalid' })), {
      global: ['P1'],
      TP: ['TP_chain', 'TP_sf']
    });
  });
  it('a single-target link in restarts the chain of the link out on another tab', () => {
    assert.deepEqual(tabs(flows, edit('TL1_li', { name: 'x' })), {
      TL1: ['TL1_chain', 'TL1_li'],
      TL2: ['TL2_lo', 'TL2_up']
    });
    assert.deepEqual(tabs(flows, edit('TL1_li2', { name: 'x' })), {
      TL1: ['TL1_li2', 'TL1_ret', 'TL1_rlo'],
      TL3: ['TL3_call', 'TL3_up']
    });
  });
  it('disabling a tab stops all of it; a layout change restarts nothing', () => {
    assert.deepEqual(tabs(flows, edit('TX', { disabled: true })), { TX: ['TX_alone', 'TX_fn'] });
    assert.deepEqual(tabs(flows, edit('TX_alone', { x: 999 })), {});
  });
});
