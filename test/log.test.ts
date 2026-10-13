import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { log } from '../src/log.ts';

describe('log', () => {
  it('writes one JSON line per event, scrubbed as a whole', t => {
    const lines: string[] = [];
    t.mock.method(process.stdout, 'write', (chunk: string) => {
      lines.push(chunk);
      return true;
    });
    log('comms', { state: 'connected', url: 'wss://u:hunter2@nodered.example.test/comms' });
    t.mock.restoreAll();
    assert.equal(lines.length, 1);
    const line = JSON.parse(lines[0] ?? '');
    assert.equal(line.event, 'comms');
    assert.equal(line.state, 'connected');
    assert.equal(line.url, 'wss://u:<redacted>@nodered.example.test/comms');
  });
});
