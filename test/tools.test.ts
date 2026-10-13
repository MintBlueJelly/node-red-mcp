import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ToolError } from '../src/errors.ts';
import type { Tool } from '../src/registry.ts';
import { TOOLS } from '../src/tools.ts';
import { testContext } from './support.ts';

const tools = Object.fromEntries(TOOLS.map(t => [t.name, t])) as Record<string, Tool>;
const run = (name: string, args: Record<string, unknown>, ctx = testContext()) =>
  tools[name]!.run(tools[name]!.input.parse(args), ctx);

describe('tool names', () => {
  // Deployments allowlist these tools by name, and an allowlist withholds a renamed tool without
  // any error. A rename has to fail here first.
  it('match tools.snapshot.txt', () => {
    const snapshot = readFileSync(new URL('./tools.snapshot.txt', import.meta.url), 'utf8')
      .split(/\r?\n/)
      .filter(Boolean);
    assert.deepEqual(TOOLS.map(t => t.name).sort(), snapshot);
  });
  it('include nothing that installs modules, stops the runtime, deletes context or deploys in full', () => {
    for (const { name } of TOOLS) {
      assert.doesNotMatch(
        name,
        /install|remove_node|module|set_flow_state|delete_context|set_flows/
      );
    }
  });
});

describe('trigger_inject', () => {
  it('refuses anything that is not an inject node', async () => {
    const ctx = testContext();
    await assert.rejects(
      run('trigger_inject', { node_id: 'A_env' }, ctx),
      err => err instanceof ToolError && /a function, not an inject node/.test(err.message)
    );
    await assert.rejects(run('trigger_inject', { node_id: 'nope' }, ctx), /no known node/);
    assert.deepEqual(ctx.client.injected, []);
  });
  it('lets only one of two concurrent calls through the cooldown', async () => {
    const ctx = testContext();
    const results = await Promise.allSettled([
      run('trigger_inject', { node_id: 'A_inj' }, ctx),
      run('trigger_inject', { node_id: 'A_inj' }, ctx)
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
    assert.deepEqual(ctx.client.injected, ['A_inj']);
  });
  it('clears the cooldown when the inject fails', async () => {
    const ctx = testContext();
    ctx.client.inject = async () => {
      throw new Error('no answer');
    };
    await assert.rejects(run('trigger_inject', { node_id: 'A_inj' }, ctx), /no answer/);
    assert.equal(ctx.injects.has('A_inj'), false);
  });
});

describe('get_flow', () => {
  it('puts the etag first, and is returned verbatim', async () => {
    const res = await run('get_flow', { id: 'A' });
    assert.equal(Object.keys(res as object)[0], 'etag');
    assert.equal(tools.get_flow?.verbatim, true);
  });
  it('refuses a flow too large to return whole, without its etag', async () => {
    const ctx = testContext();
    ctx.config.resultMaxChars = 1000;
    await assert.rejects(run('get_flow', { id: 'A' }, ctx), err => {
      assert.ok(err instanceof ToolError);
      assert.match(err.message, /too large/);
      assert.deepEqual(err.detail, {});
      return true;
    });
  });
  it('refuses a config node too large to return whole, without its etag', async () => {
    const ctx = testContext();
    ctx.client.externalDeploy(flows =>
      flows.map(o => (o.id === 'px1' ? { ...o, noproxy: ['x'.repeat(2000)] } : o))
    );
    ctx.config.resultMaxChars = 1000;
    await assert.rejects(run('get_flow', { id: 'px1' }, ctx), err => {
      assert.ok(err instanceof ToolError);
      assert.match(err.message, /config node px1 is too large/);
      assert.deepEqual(err.detail, {});
      return true;
    });
  });
  it('is the only tool whose result is not scrubbed', () => {
    assert.deepEqual(
      TOOLS.filter(t => t.verbatim).map(t => t.name),
      ['get_flow']
    );
  });
});
