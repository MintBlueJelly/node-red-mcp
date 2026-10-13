import { scrub } from './scrub.ts';
import type { JsonObject } from './values.ts';

/** Writes one JSON log line: the event name and its fields, which may not reuse `event` or `time`. */
export type Log = (event: string, fields?: JsonObject & { event?: never; time?: never }) => void;

// Scrubbed as a whole, because a field such as a URL or an error message can carry a credential.
export const log: Log = (event, fields = {}) => {
  process.stdout.write(
    `${scrub(JSON.stringify({ time: new Date().toISOString(), event, ...fields }))}\n`
  );
};
