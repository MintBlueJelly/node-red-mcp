# Configuration reference

Everything an operator sets or relies on when running the server: environment variables, the
Admin API token, HTTP endpoints, Node-RED compatibility, the container image and the logs. For
tasks, see [operations](operations.md).

## Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `NODE_RED_URL` | Yes | — | Node-RED as the server reaches it, e.g. `http://nodered:1880`. A path prefix is kept (`https://example.test/red`); `/comms` is derived from it (`ws:` or `wss:`) |
| `NODE_RED_TOKEN` | No | unset | Admin API bearer token, also sent on `/comms`; needed where `adminAuth` is on. See [`NODE_RED_TOKEN`](#node_red_token) |
| `ALLOWED_ORIGINS` | No | unset | Comma-separated host names whose web pages may call `/mcp`, besides `localhost`, `127.0.0.1` and `[::1]`; see [Endpoints](#endpoints). An entry with a scheme or port stops the server at startup |
| `PORT`, `HOST` | No | `8080`, `0.0.0.0` | Where MCP is served. `MCP_PORT` and `MCP_HOST`, as some MCP hosts set them, apply when these are unset |
| `NODE_RED_TIMEOUT_MS` | No | `30000` | Per Admin API request |
| `COMMS_HEARTBEAT_TIMEOUT_MS` | No | `45000` | Silence on `/comms` before the server reconnects; Node-RED sends a heartbeat every 15 s |
| `DEBUG_BUFFER_ITEMS`, `DEBUG_BUFFER_BYTES` | No | `1000`, `4194304` (4 MiB) | Bounds of the [debug buffer](tools.md#debug-output) |
| `RESULT_MAX_CHARS` | No | `40000` | Larger results are replaced by a preview and a hint ([Results](tools.md#results)); at least `1000` |
| `INJECT_COOLDOWN_MS` | No | `10000` | How long `trigger_inject` refuses the same node again; `0` turns it off |

A missing `NODE_RED_URL`, or a value that does not parse, stops the server at startup with exit
code 2 and the reason on stderr, instead of falling back to a default.

## `NODE_RED_TOKEN`

A bearer token for Node-RED's Admin API, for an instance with `adminAuth` on. Without `adminAuth`,
leave it unset: the Admin API and `/comms` are then open to whoever reaches Node-RED.

- **Permissions the tools use:** `flows.read`, `flows.write`, `nodes.read`, `settings.read`,
  `diagnostics.read`, `context.read`, `debug.write` and `inject.write`.
- **What `flows.write` also allows:** Node-RED grants full deploys, `PUT /flow/:id` and stopping or
  starting the flows under the same permission. This server calls none of them
  ([what is not implemented](tools.md#not-implemented)), but the token can.
- **`/comms`:** the server authenticates the WebSocket with the same token, as the editor does.

What the token lets the server reach, and what the server refuses, is in
[Security model](security.md#the-token).

## Endpoints

| Path | Behaviour |
| --- | --- |
| `/healthz` | `200` with `{"status": "ok", "comms": {…}}`: whether `/comms` is connected, since when, and how often it reconnected. Never calls the Admin API, so it is safe for liveness probes and gateway health checks; it reports `ok` while Node-RED is down |
| `/mcp` | MCP over Streamable HTTP, stateless (no session id). **No authentication**: whoever reaches it can call every tool |
| anything else | `404` with `{"error": "not found"}` |

- The server listens on `HOST:PORT` without TLS. Restrict who can reach it; see
  [Restrict access to `/mcp`](operations.md#restrict-access-to-mcp).
- A request with an `Origin` header is refused with `403` unless the origin's host name is
  `localhost`, `127.0.0.1`, `[::1]` or listed in `ALLOWED_ORIGINS`, and the refusal is logged.
  Browsers send `Origin` on every `POST`; MCP clients and gateways send none and pass. This stops a
  web page from reaching `/mcp` through DNS rebinding. `Host` is not checked.
- **Protocol revisions:** clients of the 2025 revisions (`2025-11-25`, `2025-06-18` and earlier)
  `POST` each request and get the answer as one server-sent event; `GET` and `DELETE` answer `405`.
  Clients of `2026-07-28` get plain JSON, without `initialize`.
- `initialize` and `tools/list` never call Node-RED. `resources/list`, `resources/templates/list`
  and `prompts/list` answer empty lists.
- Admin API requests time out after `NODE_RED_TIMEOUT_MS`.

## Compatibility

| Node-RED | Status |
| --- | --- |
| 5.0.8 | Tested: the unit and integration suites run against it, and the restart scope is proven against its `diffConfigs` |

The version mirrors the `node-red` devDependency in `package.json`, which moves together with the
deployed runtime ([how](../CONTRIBUTING.md#move-to-a-new-node-red-release)). The server uses
Admin API v2 (`Node-RED-API-Version: v2`). It does not check Node-RED's version: against another
release it runs, but what [restarts](tools.md#what-restarts) and the validator's checks are proven
only for the tested one.

## Image

| Property | Value |
| --- | --- |
| Base | `node:24-alpine3.24`, pinned by digest; npm, npx, corepack and yarn removed. Node runs the TypeScript sources directly |
| Memory | V8 heap capped at 320 MiB (`NODE_OPTIONS=--max-old-space-size=320`). Set the container limit to about 1.5 times that, e.g. 512 MiB: every request builds its own MCP server, and the debug buffer holds up to `DEBUG_BUFFER_BYTES` |
| Name | `ghcr.io/mintbluejelly/node-red-mcp` |
| Platforms | `linux/amd64`, `linux/arm64` |
| Port | `8080` |
| Provenance | Signed with cosign (keyless, from the release workflow); SBOM and build provenance attached. The release notes carry the image reference with its digest |
| Replicas | One: the debug buffer and the statuses live in the process ([why](decisions.md#5-comms-for-status-and-debug-output-in-one-process)) |
| Tags | `X.Y.Z`, `X.Y` and `X` per release, `latest`, and the short commit SHA |
| User | UID and GID `1000`; a read-only root filesystem works. CI runs the `linux/amd64` build that way (`test/smoke.sh`) before every release, then builds and pushes both platforms from the same commit |

Pin a release by digest, from its release notes, or by its `X.Y.Z` tag. Releases follow
[Semantic Versioning](https://semver.org); what counts as breaking is defined in
[CONTRIBUTING.md](../CONTRIBUTING.md#commits-and-releases). Releases up to 2.0.3 were built for
`linux/amd64` only, tagged `X.Y.Z` and `latest`, and not signed.

To verify a release image's signature:

```sh
cosign verify ghcr.io/mintbluejelly/node-red-mcp:X.Y.Z \
  --certificate-identity-regexp '^https://github\.com/MintBlueJelly/node-red-mcp/\.github/workflows/release\.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Logs

Every line on stdout is one JSON object: `time` (ISO 8601, UTC), `event`, and the fields below,
scrubbed of key, token and URL-credential shapes as a whole. Configuration errors at startup go to
stderr as `node-red-mcp: <reason>`.

| `event` | Fields | When |
| --- | --- | --- |
| `listening` | `version`, `port`, `nodeRed` | The server started |
| `shutdown` | `signal` | `SIGTERM` or `SIGINT` arrived; calls in flight finish, for up to 5 s |
| `tool` | `name`, `ms`, `ok`; on a write also `id`, `node_id` and `etag` as given; on failure `error` | Every tool call, read-only ones included, whose arguments passed the input schema |
| `write` | `conflict: "rev"`, `target` | Someone deployed between the server's read and its deploy; it retries once |
| `comms` | `state`: `connected` (with `url`), `disconnected`, `heartbeat-timeout`, `auth-failed`, `connect-failed` (with `error`) | The `/comms` connection changed |
| `http` | `refused: "origin"` and `origin`; or `error` | A request was refused by the Origin check, or failed in the MCP layer |

- A tool line never carries argument values beyond those three identifiers, nor any result.
- A tool line's `error` is cut to 200 characters. Error messages can name node ids, flow labels
  and URLs.
