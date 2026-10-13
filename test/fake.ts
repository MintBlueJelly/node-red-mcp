// An in-memory Admin API with Node-RED's own `rev` guard, for testing the write path without a
// runtime. `beforeDeploy` lets a test slip in someone else's deploy between read and write.
import { createHash } from 'node:crypto';
import { NodeRedHttpError } from '../src/errors.ts';
import type { FlowObject, NodeRedClient } from '../src/nodered.ts';
import { INSTALLED_TYPES, storedFixture } from './fixture.ts';

const revOf = (flows: FlowObject[]) =>
  createHash('sha256').update(JSON.stringify(flows)).digest('hex');

export interface FakeState {
  flows: FlowObject[];
  rev: string;
  deploys: number;
  beforeDeploy: (() => void) | null;
}

export type FakeClient = NodeRedClient & {
  state: FakeState;
  externalDeploy: (mutate: (flows: FlowObject[]) => FlowObject[]) => void;
};

export function fakeClient({
  flows = storedFixture(),
  types = INSTALLED_TYPES
}: {
  flows?: FlowObject[];
  types?: string[];
} = {}): FakeClient {
  const state: FakeState = {
    flows: structuredClone(flows),
    rev: '',
    deploys: 0,
    beforeDeploy: null
  };
  state.rev = revOf(state.flows);
  const unused = async () => {
    throw new Error('not faked');
  };
  return {
    state,
    externalDeploy(mutate) {
      state.flows = mutate(structuredClone(state.flows));
      state.rev = revOf(state.flows);
    },
    getFlows: async () => ({ rev: state.rev, flows: structuredClone(state.flows) }),
    getNodes: async () => [{ module: 'node-red', name: 'nodes', types, enabled: true }],
    async deployFlows(rev, next) {
      if (state.beforeDeploy) {
        const hook = state.beforeDeploy;
        state.beforeDeploy = null;
        hook();
      }
      if (rev !== state.rev) {
        throw new NodeRedHttpError(409, 'Node-RED answered POST /flows with 409: version_mismatch');
      }
      state.flows = structuredClone(next);
      state.rev = revOf(state.flows);
      state.deploys += 1;
      return { rev: state.rev };
    },
    getSettings: unused,
    getDiagnostics: unused,
    getFlowsState: unused,
    getContext: unused,
    setDebugState: unused,
    inject: unused
  };
}
