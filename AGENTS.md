# Working in this repository

An MCP server for authoring and troubleshooting Node-RED flows: flows over the Admin API, node
status, debug output and runtime events over the editor's WebSocket (`/comms`), served as stateless
Streamable HTTP. It holds an Admin API token, and a flow it deploys can run JavaScript inside
Node-RED, so this server is what stands between the agent and the running automation.

**This repository holds the code and the image.** Deployments pin a released image by digest;
nothing about a deployment belongs here.

Developer documentation: [CONTRIBUTING.md](CONTRIBUTING.md) (running, tests, moving to a new
Node-RED release, releases, [code style](CONTRIBUTING.md#code-style) and
[documentation](CONTRIBUTING.md#documentation)). Why the invariants below exist, and where their
limits are: [docs/security.md](docs/security.md); why the design is what it is:
[docs/decisions.md](docs/decisions.md).

## Invariants

These cause real harm if violated. Everything else is a preference. This block is the contract:
[docs/security.md § Guarantees](docs/security.md#guarantees) states each invariant for readers,
with its limits and tests, and never claims more than the invariant does; a change to one changes
both ([documentation triggers](CONTRIBUTING.md#documentation)).

- **There is one write path, in `src/writer.ts`.** Every flow write goes through `createWriter`: a fresh
  `GET /flows`, a pure plan, the etag, the outside-unchanged check, the validator, then
  `POST /flows` with `rev` and `Node-RED-Deployment-Type: flows`. Never add `PUT /flow/:id`, a full
  deploy, or a second way to deploy; each loses a guarantee
  [tools.md § Making a change](docs/tools.md#making-a-change) lists. Writes run one at a time.
- **What is not implemented stays unimplemented.** Deployments rely on there being no tool that
  installs, removes or enables node modules, starts or stops the runtime, deletes context, writes
  credentials, or deploys in full, and on flow writes refusing `libs` and `exec` nodes, which
  would install modules or run shell commands. `src/nodered.ts` has no call for any of these.
  `test/tools.test.ts` checks the names; the review checks the substance.
- **Credentials are never written.** A node or config node carrying `credentials`, and a `cred`
  env value given in plain text, are refused (`normalizeMembers`, `updateGlobal`,
  `validateFlows`). Node-RED keeps stored credentials when a deploy omits them, and never returns
  them.
- **A refusal never carries an etag**, and neither does a `get_flow` too large to return whole. A
  client given one resends its stale or partial node list with it, and the write deletes what it
  left out.
- **What restarts is Node-RED's answer, not ours.** `src/diff.ts` follows Node-RED's `diffConfigs`
  step by step; keep its plain-object lookups, because Node-RED's results depend on how they coerce
  ids. `test/diff.test.ts` requires the same answer as the `diffConfigs` of the pinned
  devDependency for every generated change, and `test/integration/scope.test.ts` measures the
  result with counters. A restart-scope claim needs both. When the `node-red` devDependency moves,
  which it does only with the deployed runtime, both run against the new version.
- **Web pages on other origins never reach `/mcp`.** `httpListener` (`src/server.ts`) answers 403
  to a request whose `Origin` names a host other than localhost, `127.0.0.1`, `[::1]` or one in
  `ALLOWED_ORIGINS`, before the MCP handler sees it; this is what stops DNS rebinding. Never route a
  request around it or widen its default list. `test/server.test.ts` checks it.
- **Tool names are an interface.** Deployments allowlist them by name, and an allowlist silently
  withholds a renamed tool. `test/tools.snapshot.txt` fails on any change. A rename or a new tool
  is a user-facing change that deployments must hear of, and a rename or removal is breaking.
- **Every input schema rejects unknown keys where the keys are this server's.** Each tool's `input`
  is a `z.strictObject`, and so is `flow`. A default `z.object` strips an unknown key, so a misspelt
  optional argument on a write turns into a silent `no_op`. Node objects, env entries, `subflow` and
  `node` are records, because their keys are Node-RED's; `subflow` is held to `SUBFLOW_KEYS` in
  `updateGlobal`.
- **Results are data, and scrubbed.** `invoke` (`src/registry.ts`) starts every result and error
  of a tool call with `NOTICE` and runs `scrub()` over it, except the result of a tool marked
  `verbatim`. Arguments the input schema refuses never reach `invoke`; the SDK answers them. Only `get_flow` is: `update_flow` and `update_global` take its content back, and a
  masked value would be deployed over the stored one. Mark no other tool `verbatim` unless a write
  takes its result back.
- **`initialize`, `tools/list` and `/healthz` never reach the Admin API.** Gateways health-check
  every backend every few seconds, and the server must stay listable while Node-RED is down.
  `resources/list`, `resources/templates/list` and `prompts/list` answer empty lists, because some
  aggregating gateways mark a backend that answers -32601 as degraded.
- **Log lines carry no values.** A tool call logs its name, duration and outcome; a write adds the
  `id`, `node_id` and `etag` it was given ([format](docs/configuration.md#logs)). Never flow
  content, node properties, context or debug output. `log` (`src/log.ts`) scrubs every line, since
  a URL or an error message can carry a credential.
- **Nothing about the environments that run this server goes into this repository** — not in
  files, not in commit messages, not in test fixtures. No cluster, host or repository names, no
  namespaces, internal domains or IPs, no decision-record numbers from other repositories, no node
  modules or flow content from a real instance
  ([publication hygiene](CONTRIBUTING.md#code-style)). Screen the diff and the message before
  committing, not after.

## Layout

| Path | Holds |
| --- | --- |
| `.github/workflows/release.yml`, `release-please-config.json` | CI with the integration suite, release pull request, signed multi-arch image, digest in the release notes |
| `.github/dependabot.yml` | Dependency updates |
| `biome.json`, `.editorconfig` | Formatter and linter settings |
| `docs/` | Reader documentation and the decision log |
| `node-red-mcp.dockerfile` | The image |
| `src/comms.ts` | The `/comms` client: statuses, debug output, runtime events, heartbeat and reconnect |
| `src/config.ts` | Environment parsing; refuses what does not parse |
| `src/diff.ts` | What a modified-flows deploy restarts, the way Node-RED computes it |
| `src/errors.ts` | `ToolError` (refusals, shown verbatim), `NodeRedHttpError` (an error status) and `NodeRedUnreachableError` (no answer) |
| `src/flows.ts` | Pure functions over the flat flow array: index, etag, status resolution, search, `describeScope` |
| `src/log.ts` | The JSON log line |
| `src/main.ts` | Startup, wiring, shutdown |
| `src/nodered.ts` | Admin API client: only the calls the tools need |
| `src/registry.ts` | Tool definition, annotation presets, data notice, scrub, result cap, error mapping, call log |
| `src/ring.ts` | The bounded debug buffer and its cursor |
| `src/scrub.ts` | Key, token and URL-credential shapes masked in results and errors |
| `src/server.ts` | HTTP front (`/healthz`, `/mcp` behind the Origin check) and MCP wiring |
| `src/tools.ts` | The 17 tools, in their user-facing order |
| `src/validate.ts` | Structural validation; refuses only what a change introduces |
| `src/values.ts` | Narrowing helpers for untyped JSON (`isPlainObject`, `asRecord`, `asArray`) |
| `src/writer.ts` | The write path and the plans for each kind of change |
| `test/*.test.ts` | Unit tests; `fake.ts` is an in-memory Admin API, `support.ts` a tool context over it |
| `test/integration/` | Live tests: the pinned Node-RED and this server as child processes |
| `test/smoke.sh` | The image smoke test CI runs: read-only root filesystem, MCP initialize, Origin check |

## Before finishing

- `npm run check` passes: formatting, lint, import order, types and unit tests.
- A change to the write path, the validator, the restart scope, `/comms` or the HTTP surface also
  passes `npm run test:integration` ([CONTRIBUTING.md](CONTRIBUTING.md#integration-tests)).
- A user-facing change ([CONTRIBUTING.md](CONTRIBUTING.md#pull-requests) lists them) is called
  out when reporting the change.
- Docs: a change listed in the [triggers](CONTRIBUTING.md#documentation) updates the named
  documents in the same change, and every document statement you touch is re-verified against the
  code. Documents describe what the code does now; planned work goes in an issue.
- The diff and the commit message are free of environment details (see the last invariant).

## Rules no tool checks

[Code style](CONTRIBUTING.md#code-style) lists them: comments, ordering, naming, the narrowing
helpers and the tool-name rules. Follow them in every change; the formatter and linter do not.
