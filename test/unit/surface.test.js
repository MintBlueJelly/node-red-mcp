import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { loadConfig } from '../../src/config.js';
import { ok } from '../../src/output.js';
import { createHttpServer, toolNames } from '../../src/server.js';

describe('tool names', () => {
    // Deployments allowlist these tools by name, and an allowlist withholds a renamed tool without
    // any error. A rename has to fail here first.
    it('match tools.snapshot.txt', () => {
        const snapshot = readFileSync(new URL('../tools.snapshot.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean);
        assert.deepEqual([...toolNames].sort(), snapshot);
    });
    it('include nothing that installs modules, stops the runtime, deletes context or deploys in full', () => {
        for (const name of toolNames) assert.doesNotMatch(name, /install|remove_node|module|set_flow_state|delete_context|set_flows/);
    });
});

describe('loadConfig', () => {
    it('needs NODE_RED_URL and refuses values that do not parse', () => {
        assert.throws(() => loadConfig({}), /NODE_RED_URL is required/);
        assert.throws(() => loadConfig({ NODE_RED_URL: 'nodered:1880x' }), /not an http\(s\) URL/);
        assert.throws(() => loadConfig({ NODE_RED_URL: 'http://n:1880', PORT: '80a' }), /PORT must be an integer/);
    });
    it('takes the port from MCP_PORT when PORT is unset', () => {
        assert.equal(loadConfig({ NODE_RED_URL: 'http://n:1880', MCP_PORT: '9090' }).port, 9090);
        assert.equal(loadConfig({ NODE_RED_URL: 'http://n:1880', MCP_PORT: '9090', PORT: '7070' }).port, 7070);
    });
    it('defaults', () => {
        const c = loadConfig({ NODE_RED_URL: 'http://n:1880/' });
        assert.equal(c.nodeRedUrl, 'http://n:1880');
        assert.equal(c.port, 8080);
        assert.deepEqual(c.allowedOrigins, []);
        assert.equal(c.injectCooldownMs, 10000);
    });
    it('takes ALLOWED_ORIGINS as host names and refuses a scheme or port', () => {
        assert.deepEqual(loadConfig({ NODE_RED_URL: 'http://n:1880', ALLOWED_ORIGINS: ' Tools.Example.test, [::1],' }).allowedOrigins, ['tools.example.test', '[::1]']);
        assert.throws(() => loadConfig({ NODE_RED_URL: 'http://n:1880', ALLOWED_ORIGINS: 'https://tools.example.test' }), /host names without scheme or port/);
        assert.throws(() => loadConfig({ NODE_RED_URL: 'http://n:1880', ALLOWED_ORIGINS: 'tools.example.test:8443' }), /host names without scheme or port/);
    });
});

describe('/mcp', () => {
    // A web page whose name resolves to this server's address must not reach the tools.
    it('refuses web pages on other origins with 403; clients without Origin pass', async () => {
        const deps = { config: { allowedOrigins: ['tools.example.test'], resultMaxChars: 40000 }, log: () => {}, comms: { state: () => ({}) } };
        const server = createHttpServer(deps, 'test');
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } } };
        const post = async (origin) => (await fetch(`http://127.0.0.1:${server.address().port}/mcp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(origin === undefined ? {} : { Origin: origin }) },
            body: JSON.stringify(initialize),
        })).status;
        try {
            assert.equal(await post(), 200);
            assert.equal(await post('http://localhost:6274'), 200);
            assert.equal(await post('http://[::1]:6274'), 200);
            assert.equal(await post('https://tools.example.test'), 200);
            assert.equal(await post('http://attacker.example:8080'), 403);
            assert.equal(await post('http://tools.example.test.attacker.example'), 403);
            assert.equal(await post('null'), 403);
        } finally {
            server.close();
        }
    });
});

describe('ok', () => {
    it('caps a large result and says how to narrow it', () => {
        const res = JSON.parse(ok({ big: 'x'.repeat(5000) }, 1000).content[0].text);
        assert.equal(res.truncated, true);
        assert.ok(res.preview.length <= 1000);
    });
});
