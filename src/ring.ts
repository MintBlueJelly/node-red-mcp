// Bounded event buffer for what arrives over /comms. Bounded by count and by bytes, because
// Node-RED publishes debug output without any rate limit and one busy flow can fill memory.
import { randomBytes } from 'node:crypto';

/** What arrives over /comms, as the ring keeps it; `seq` is assigned on entry. */
export interface RingEntry {
  seq: number;
  kind?: string;
  at?: number;
  id?: string;
  alias?: string;
  flow?: string;
  msg?: unknown;
  msgTruncated?: boolean;
  [key: string]: unknown;
}

export interface RingPage {
  items: RingEntry[];
  skipped: number | undefined;
  missed: number | undefined;
  reset: true | undefined;
  cursor: string;
}

export class Ring {
  readonly maxItems: number;
  readonly maxBytes: number;
  readonly maxItemChars: number;
  readonly bootId = randomBytes(4).toString('hex');
  private items: Array<{ entry: RingEntry; size: number }> = [];
  private bytes = 0;
  private seq = 0;
  private dropped = 0;

  constructor({
    maxItems,
    maxBytes,
    maxItemChars = 4000
  }: {
    maxItems: number;
    maxBytes: number;
    maxItemChars?: number;
  }) {
    this.maxItems = maxItems;
    this.maxBytes = maxBytes;
    this.maxItemChars = maxItemChars;
  }

  push(item: Omit<RingEntry, 'seq'>): number {
    const entry: RingEntry = { seq: ++this.seq, ...item };
    if (typeof entry.msg === 'string' && entry.msg.length > this.maxItemChars) {
      entry.msg = entry.msg.slice(0, this.maxItemChars);
      entry.msgTruncated = true;
    }
    const size = JSON.stringify(entry).length;
    this.items.push({ entry, size });
    this.bytes += size;
    while (
      this.items.length > this.maxItems ||
      (this.bytes > this.maxBytes && this.items.length > 1)
    ) {
      this.bytes -= this.items.shift()?.size ?? 0;
      this.dropped += 1;
    }
    return entry.seq;
  }

  /**
   * The newest `limit` matching entries after `cursor`, oldest first. `skipped` counts older
   * matches left out, `missed` the entries evicted before they could be read. The returned cursor
   * is always the head, so the next read sees only what arrives after this one. A cursor from
   * before a restart (another boot id) reads from the oldest entry and says `reset`.
   */
  read({
    cursor,
    filter = () => true,
    limit
  }: {
    cursor?: string;
    filter?: (entry: RingEntry) => boolean;
    limit: number;
  }): RingPage {
    let after = 0;
    let reset = false;
    if (cursor) {
      const [boot, seq] = String(cursor).split(':');
      if (boot === this.bootId && Number.isInteger(Number(seq))) after = Number(seq);
      else reset = true;
    }
    const oldest = this.items[0]?.entry.seq ?? this.seq + 1;
    const missed = after && after + 1 < oldest ? oldest - after - 1 : 0;
    const matching = this.items.map(i => i.entry).filter(e => e.seq > after && filter(e));
    const page = matching.slice(-limit);
    return {
      items: page,
      skipped: matching.length - page.length || undefined,
      missed: missed || undefined,
      reset: reset || undefined,
      cursor: `${this.bootId}:${this.seq}`
    };
  }

  stats(): { items: number; bytes: number; dropped: number; maxItems: number; maxBytes: number } {
    return {
      items: this.items.length,
      bytes: this.bytes,
      dropped: this.dropped,
      maxItems: this.maxItems,
      maxBytes: this.maxBytes
    };
  }
}
