// Configuration from the environment. A value that does not parse fails startup rather than falling
// back to a default, so a typo in a manifest shows up as a crashlooping pod, not as silent defaults.

export interface Config {
  nodeRedUrl: string;
  nodeRedToken: string | undefined;
  host: string;
  port: number;
  /** Host names whose web pages may call /mcp, besides localhost. */
  allowedOrigins: string[];
  requestTimeoutMs: number;
  heartbeatTimeoutMs: number;
  debugBufferItems: number;
  debugBufferBytes: number;
  resultMaxChars: number;
  injectCooldownMs: number;
}

type Env = Record<string, string | undefined>;

function int(env: Env, name: string, fallback: number, min = 1): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${name} must be an integer >= ${min}, got "${raw}"`);
  }
  return value;
}

// Host names, not origins: an entry with a scheme or port would never match a browser's Origin, and
// would silently refuse the client it was meant to admit.
function hostNames(env: Env, name: string): string[] {
  const raw = env[name];
  if (raw === undefined || raw === '') return [];
  return raw
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean)
    .map(entry => {
      let hostname: string | undefined;
      try {
        ({ hostname } = new URL(`http://${entry}`));
      } catch {
        // reported below
      }
      if (hostname !== entry.toLowerCase()) {
        throw new Error(`${name} takes host names without scheme or port, got "${entry}"`);
      }
      return hostname;
    });
}

export function loadConfig(env: Env = process.env): Config {
  const nodeRedUrl = env.NODE_RED_URL;
  if (!nodeRedUrl) throw new Error('NODE_RED_URL is required, e.g. http://nodered:1880');
  let protocol: string | undefined;
  try {
    ({ protocol } = new URL(nodeRedUrl));
  } catch {
    // reported below
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`NODE_RED_URL is not an http(s) URL: "${nodeRedUrl}"`);
  }
  return {
    nodeRedUrl: nodeRedUrl.replace(/\/+$/, ''),
    nodeRedToken: env.NODE_RED_TOKEN || undefined,
    // MCP_PORT and MCP_HOST, as some MCP hosts set them, apply where PORT and HOST are unset.
    host: env.HOST || env.MCP_HOST || '0.0.0.0',
    port: int(env, 'PORT', int(env, 'MCP_PORT', 8080)),
    allowedOrigins: hostNames(env, 'ALLOWED_ORIGINS'),
    requestTimeoutMs: int(env, 'NODE_RED_TIMEOUT_MS', 30000),
    heartbeatTimeoutMs: int(env, 'COMMS_HEARTBEAT_TIMEOUT_MS', 45000),
    debugBufferItems: int(env, 'DEBUG_BUFFER_ITEMS', 1000),
    debugBufferBytes: int(env, 'DEBUG_BUFFER_BYTES', 4 * 1024 * 1024),
    resultMaxChars: int(env, 'RESULT_MAX_CHARS', 40000, 1000),
    injectCooldownMs: int(env, 'INJECT_COOLDOWN_MS', 10000, 0)
  };
}
