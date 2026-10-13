import type { JsonObject } from './values.ts';

/**
 * A refusal the caller can act on: a wrong id, a stale etag, a rule this server enforces. The
 * message and `detail` are returned to the agent as they are.
 */
export class ToolError extends Error {
  readonly detail: JsonObject;

  constructor(message: string, detail: JsonObject = {}) {
    super(message);
    this.detail = detail;
  }
}

/** Node-RED answered with an error status. The message names the request, the status and its detail. */
export class NodeRedHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Node-RED did not answer: the connection failed or timed out. */
export class NodeRedUnreachableError extends Error {}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
