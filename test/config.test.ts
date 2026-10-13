import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.ts';

describe('loadConfig', () => {
  it('needs NODE_RED_URL and refuses values that do not parse', () => {
    assert.throws(() => loadConfig({}), /NODE_RED_URL is required/);
    assert.throws(() => loadConfig({ NODE_RED_URL: 'nodered:1880x' }), /not an http\(s\) URL/);
    assert.throws(
      () => loadConfig({ NODE_RED_URL: 'http://n:1880', PORT: '80a' }),
      /PORT must be an integer/
    );
  });
  it('takes the port from MCP_PORT when PORT is unset', () => {
    assert.equal(loadConfig({ NODE_RED_URL: 'http://n:1880', MCP_PORT: '9090' }).port, 9090);
    assert.equal(
      loadConfig({ NODE_RED_URL: 'http://n:1880', MCP_PORT: '9090', PORT: '7070' }).port,
      7070
    );
  });
  it('defaults', () => {
    const c = loadConfig({ NODE_RED_URL: 'http://n:1880/' });
    assert.equal(c.nodeRedUrl, 'http://n:1880');
    assert.equal(c.port, 8080);
    assert.deepEqual(c.allowedOrigins, []);
    assert.equal(c.injectCooldownMs, 10000);
  });
  it('takes ALLOWED_ORIGINS as host names and refuses a scheme or port', () => {
    assert.deepEqual(
      loadConfig({ NODE_RED_URL: 'http://n:1880', ALLOWED_ORIGINS: ' Tools.Example.test, [::1],' })
        .allowedOrigins,
      ['tools.example.test', '[::1]']
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_RED_URL: 'http://n:1880',
          ALLOWED_ORIGINS: 'https://tools.example.test'
        }),
      /host names without scheme or port/
    );
    assert.throws(
      () =>
        loadConfig({ NODE_RED_URL: 'http://n:1880', ALLOWED_ORIGINS: 'tools.example.test:8443' }),
      /host names without scheme or port/
    );
  });
});
