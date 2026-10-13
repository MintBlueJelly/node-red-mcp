/** An object as Node-RED sends or accepts it; each value is narrowed where it is read. */
export type JsonObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object itself, or an empty one for anything else, so a missing section reads as empty. */
export function asRecord(value: unknown): JsonObject {
  return isPlainObject(value) ? value : {};
}

/** The array itself, or an empty one for anything else, so a missing list reads as empty. */
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
