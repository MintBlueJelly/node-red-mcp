# Working in this repository

An MCP server for Node-RED: flows over the Admin API, status and debug output over the editor's
WebSocket, served as stateless Streamable HTTP. `README.md` explains **why** it is built the way it
is; this file covers how to work on it.

**This repository is the code only.** The image is built here and pinned by digest in a separate
deployment repository, so a change here reaches an environment only when that pin moves.

## Invariants

These cause real harm if violated. Everything else is a preference.

- **Nothing about the environments that run this server goes into this repository** — not in
  files, not in commit messages, not in test fixtures. No cluster, host or repository names, no
  namespaces, internal domains or IPs, no decision-record numbers from other repositories, no
  node modules or flow content from a real instance. The repository is hosted on GitHub. Screen the
  diff and the message before committing, not after.
- **Web pages on other origins never reach `/mcp`.** `createHttpServer` answers 403 to a request
  whose `Origin` names a host other than localhost, `127.0.0.1`, `[::1]` or one in
  `ALLOWED_ORIGINS`, before an MCP server is built for it; this is what stops DNS rebinding. Never
  route a request around it or widen its default list. `test/unit/surface.test.js` checks it.
- **There is one write path, in `src/writer.js`.** Every write goes through `createWriter`: fresh
  `GET /flows`, a pure plan, the etag, the outside-unchanged check, the validator, then
  `POST /flows` with `rev` and `Node-RED-Deployment-Type: flows`. Never add `PUT /flow/:id`, a full
  deploy, or a second way to deploy. Each one loses a guarantee the README lists.
- **What is not implemented stays unimplemented.** Deployments rely on there being no tool that
  installs, removes or enables node modules, starts or stops the runtime, deletes context, writes
  credentials, or deploys in full, and on flow writes refusing `libs` and `exec` nodes, which
  would install modules or run shell commands. `test/unit/surface.test.js` checks the names; the
  review checks the substance.
- **A refusal never carries an etag**, and neither does a `get_flow` too large to return whole. A
  client given one resends its stale or partial node list with it, and the write deletes what it
  left out.
- **Tool names are an interface.** Deployments allowlist them by name, and an allowlist silently
  withholds a renamed tool. `test/tools.snapshot.txt` fails on any change. A rename or a new tool
  is a version bump and a note to the deployment repository.
- **Every input schema rejects unknown keys.** `server.js` wraps each tool's input in
  `z.strictObject`, and nested objects use `z.strictObject` too. A default `z.object` strips an
  unknown key, so a misspelt optional argument on a write turns into a silent `no_op`.
- **What restarts is Node-RED's answer, not ours.** `src/diff.js` follows Node-RED's `diffConfigs`
  step by step; keep its plain-object lookups, because Node-RED's results depend on how they coerce
  ids. `test/unit/diff.test.js` requires the same answer as the `diffConfigs` of the pinned
  devDependency for every generated change, and `test/integration/scope.test.js` measures the
  result with counters. A restart-scope claim needs both. When the `node-red` devDependency moves,
  which it does only with the deployed runtime, both run against the new version.

## Layout

```text
src/index.js      startup, wiring, shutdown
src/config.js     environment parsing; refuses what does not parse
src/server.js     stateless Streamable HTTP, /healthz, tool registration
src/tools.js      the 17 tools
src/writer.js     the write path and the plans for each kind of change
src/flows.js      pure functions over the flat flow array, status resolution, describeScope
src/diff.js       what a modified-flows deploy restarts, the way Node-RED computes it
src/validate.js   structural validation; refuses only what a change introduces
src/comms.js      the /comms client: statuses, debug, runtime events, reconnect
src/ring.js       the bounded debug buffer and its cursor
src/nodered.js    Admin API client
src/output.js     result formatting, caps, errors
test/unit/        no running Node-RED; diff.test.js loads its diffConfigs from the devDependency
test/integration/ spawns the pinned Node-RED and the server as child processes
test/support/     fixtures, fake Admin API, harness, MCP client
```

## Commands

```sh
npm ci
npm test
npm run test:integration    # about a minute; the SIGSTOP test is skipped on Windows and runs in CI
```

## Releasing

Bump `version` in `package.json` and push to `main`. CI publishes only from `main`, only a version
without a GitHub release and without an image, and the release notes carry the digest the deployment
repository pins. Actions and the base image are pinned by digest; `.github/dependabot.yml` proposes
moving them.
