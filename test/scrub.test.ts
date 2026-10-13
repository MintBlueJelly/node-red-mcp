import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scrub } from '../src/scrub.ts';

describe('scrub', () => {
  it('masks keys, token prefixes, bearer tokens and JWTs in free text', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    assert.equal(
      scrub(`key sk-canary0123456789, auth Bearer abcdefghijkl, ${jwt}; ghp_${'a'.repeat(36)}`),
      'key <redacted>, auth <redacted>, <redacted>; <redacted>'
    );
  });

  it('masks credentials inside URLs, and only secret-named query parameters', () => {
    assert.equal(
      scrub(
        'mqtt://user:hunter2@broker.example.test:1883 and https://x.example.test/a?page=2&api_key=abc123&token=t1'
      ),
      'mqtt://user:<redacted>@broker.example.test:1883 and https://x.example.test/a?page=2&api_key=<redacted>&token=<redacted>'
    );
  });

  it('keeps JSON text valid when a masked value ends at an escaped quote', () => {
    const json = JSON.stringify({
      msg: JSON.stringify({ url: 'https://x.example.test/?token=abc', at: 'u:p@h' })
    });
    const out = scrub(json);
    assert.doesNotMatch(out, /abc/);
    assert.equal(JSON.parse(JSON.parse(out).msg).url, 'https://x.example.test/?token=<redacted>');
  });

  // Debug output is written by whatever a flow receives, so a backtracking rule would let a
  // crafted message block the event loop: /healthz and every call with it.
  it('stays linear on input built to make its rules backtrack', () => {
    const inputs = [
      '?key'.repeat(250_000),
      `?${'key'.repeat(330_000)}`,
      'a.'.repeat(500_000),
      `://${'a:'.repeat(500_000)}`,
      'eyJabcde.'.repeat(110_000),
      `Bearer ${'a'.repeat(7)} `.repeat(60_000)
    ];
    for (const input of inputs) {
      const started = performance.now();
      scrub(input);
      const ms = performance.now() - started;
      assert.ok(ms < 500, `${input.slice(0, 12)}… took ${Math.round(ms)} ms`);
    }
  });
});
