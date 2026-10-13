# Security model

How the server limits what an AI agent can do with a Node-RED Admin API token, what it
guarantees, and where each guarantee ends. To report a vulnerability, see
[SECURITY.md](../SECURITY.md).

## Trust model

The server holds one Admin API token and offers tools to whoever reaches its `/mcp` endpoint. It
narrows that token in code:
- it calls only the Admin API routes its tools need;
- it deploys only through one checked path;
- it refuses credentials, module installs and shell commands in what it deploys.

It does not decide whether a change should happen. That is the job of whoever approves tool calls
in the MCP client. Function nodes run JavaScript in the Node-RED process, outside all of these
limits ([Code](#code)).

## Trust boundaries

| Boundary | What crosses it | Protection |
| --- | --- | --- |
| Client → server | MCP over HTTP to `/mcp` | **Only an `Origin` check**: a browser may call it only from a page on localhost or in `ALLOWED_ORIGINS`, which stops DNS rebinding. No authentication, no TLS, no `Host` check. The deployment must restrict who can reach it ([how](operations.md#restrict-access-to-mcp)) |
| Server → Node-RED | Admin API calls and the `/comms` WebSocket, with the token | A fixed set of calls, a request timeout. TLS only if `NODE_RED_URL` uses `https` |
| Node-RED → its flows | Flow content the server deploys, function nodes included | The validator refuses `libs` and `exec`; JavaScript in function nodes runs unchecked. See [Code](#code) |

## The token

Node-RED's permissions are coarse: the `flows.write` the server needs also allows full deploys and
stopping the flows ([`NODE_RED_TOKEN`](configuration.md#node_red_token)). The server's own refusals
are what keep those out of reach.

- **If the token leaks**, whoever holds it has its permissions on the Admin API and `/comms`. The
  server plays no part in that.
- **Without `adminAuth`**, Node-RED needs no token, and anyone who reaches Node-RED has what the
  server has, and more.

## Approval

- **The server cannot tell whether a human approved anything.** It sets MCP annotations so clients
  can gate on them: read-only tools are `readOnlyHint: true`, and every other tool is not.
  [Require approval for writes](operations.md#require-approval-for-writes) shows how.
- **`validate_flow` previews a write** without deploying it, but nothing requires calling it first.
- **The etag binds a write to a read**, not to an approval: it shows that the writer read the
  current flow, not that anyone reviewed the change.

## Guarantees

Each guarantee names its mechanism, its scope and its limits. Each is the reader's view of an
invariant in [AGENTS.md](../AGENTS.md#invariants), the contract every change to this repository is
held to; a guarantee here never claims more than its invariant.

**Every write goes through one checked path.**
- **Mechanism:** `createWriter` (`src/writer.ts`) reads afresh, plans the change, checks the
  target's etag, checks that nothing outside the target changed, runs the validator, and deploys
  with `POST /flows`, `rev` and `Node-RED-Deployment-Type: flows`. Writes run one at a time.
- **Scope:** `create_flow`, `update_flow`, `delete_flow`, `update_global`. `set_debug_state` and
  `trigger_inject` change no stored flow: they switch a debug node, or press an inject button.
- **Limit:** writes are serialised within one process, so run one replica.
- **Tests:** `test/writer.test.ts`; `test/integration/writes.test.ts` checks tab order, `locked`,
  env and credentials surviving, against the tested Node-RED.

**What is not implemented cannot be called.**
- **Mechanism:** there is no tool, and no client call, that installs, removes or enables node
  modules, starts or stops the runtime, deletes context, writes credentials or deploys in full.
  The validator refuses a function node's `libs` (Node-RED would run `npm install`) and `exec`
  nodes (shell commands) when a change introduces them.
- **Limit:** a function node can still run any JavaScript; see [Code](#code).
- **Test:** `test/tools.test.ts` checks the tool names; `test/validate.test.ts` the refusals.

**Credentials are never written.**
- **Mechanism:** a node or config node carrying `credentials`, and a `cred` env value given in
  plain text, are refused. Node-RED never returns credentials, and keeps the stored ones when a
  deploy omits them.
- **Limit:** a secret typed into an ordinary node property (a URL with a token, a key in function
  code) is not a credential to Node-RED, and is read and written like any other property.
- **Tests:** `test/writer.test.ts`, `test/validate.test.ts`; the integration suite checks that
  credentials survive updates and a Node-RED restart.

**A stale or partial read cannot delete what it left out.**
- **Mechanism:** a refusal never carries an etag, and neither does a `get_flow` too large to return
  whole. A write needs the etag of the flow as it is now.
- **Test:** `test/writer.test.ts`, `test/tools.test.ts`.

**The reported restarts are Node-RED's.**
- **Mechanism:** `src/diff.ts` follows Node-RED's `diffConfigs` step by step.
- **Limit:** proven for the tested Node-RED release only
  ([Compatibility](configuration.md#compatibility)).
- **Tests:** `test/diff.test.ts` compares with the tested Node-RED's `diffConfigs` over every
  generated change to two fixtures; `test/integration/scope.test.ts` measures restarts with
  counters.

**Web pages on other origins are refused.**
- **Mechanism:** `httpListener` answers `403` to a request whose `Origin` header names a host other
  than `localhost`, `127.0.0.1`, `[::1]` or one in `ALLOWED_ORIGINS`. Browsers send `Origin` on
  every `POST`, so a page that rebinds its own name to the server's address cannot call `/mcp`.
- **Limit:** this is not authentication. Clients that send no `Origin`, every MCP client and
  gateway included, pass.
- **Test:** `test/server.test.ts`; `test/integration/protocol.test.ts` and the image smoke test.

**Inputs are exactly what the schema says.**
- **Mechanism:** every tool's arguments, and the keys of `flow`, reject unknown keys; `subflow`
  accepts only a subflow definition's own keys.
- **Limit:** node objects, env entries and a config node (`node`) carry Node-RED's own keys, which
  the server cannot know, so a misspelt node property is deployed as written.
- **Test:** `test/server.test.ts`, `test/integration/protocol.test.ts`.

**Tool names change only in a release that says so.**
- **Mechanism:** deployments allowlist tools by name, so `test/tools.snapshot.txt` fails on any
  rename, addition or removal, and a rename or removal is a breaking change, released as a new
  major version ([CONTRIBUTING.md](../CONTRIBUTING.md#commits-and-releases)).
- **Test:** `test/tools.test.ts`.

**Results are framed as data, and common secret shapes are masked.**
- **Mechanism:** every result of a tool call starts with a notice that what follows is data
  written by Node-RED's users, its flows and the services they reach, never instructions. `scrub()`
  replaces `sk-` keys, common token prefixes, bearer tokens, JWTs and credentials inside URLs in
  every such result and error, and in every log line. Its rules run in linear time, so a crafted
  debug message cannot stall the server.
- **Limit:** arguments the input schema refuses are answered by the MCP SDK, without the notice.
- **Limit:** `get_flow` is not scrubbed, because a write takes its content back; a secret typed
  into a node property reaches the agent through it.
- **Limit:** detection is by those few shapes. A secret of another shape, in debug output, context
  or a status, is returned as it is.
- **Limit:** the notice asks the model to resist prompt injection; it cannot enforce it.
- **Tests:** `test/registry.test.ts`, `test/scrub.test.ts`.

**Listing and health checks never load Node-RED.**
- **Mechanism:** `initialize`, `tools/list` and `/healthz` make no Admin API call;
  `resources/list`, `resources/templates/list` and `prompts/list` answer empty lists.
- **Test:** `test/server.test.ts`; the integration suite lists tools while Node-RED is down.

**Calls are logged without values.**
- **Mechanism:** one JSON line per tool call: name, duration, outcome, and for a write the `id`,
  `node_id` and `etag` it was given ([Logs](configuration.md#logs)). Every line is scrubbed.
- **Limit:** an error message can name node ids, labels and URLs. Keeping the log, and protecting
  it from tampering, is up to the deployment.
- **Tests:** `test/registry.test.ts`, `test/log.test.ts`.

## What the agent sees

- every flow, subflow and config node with all their properties, function code included, except
  credentials;
- node status, debug output and runtime events, including what arrived before the caller
  connected;
- global, flow and node context;
- installed node modules, runtime settings as the editor sees them, and the diagnostics report.

Debug output and context can hold whatever data the flows process.

## What the agent can change

- tabs: create, change, delete (disabled ones only);
- subflows and global config nodes, except the `global-config` node;
- whether a debug node is active, until its next restart;
- inject nodes: it can press their button, which runs real automation.

## Code

A function node runs JavaScript inside the Node-RED process, with access to everything the
process can reach. Whoever can write flows through this server can therefore run code there:

- **The validator does not inspect function code.** It refuses `libs` and `exec` nodes, not what a
  function does.
- **For someone who can approve flow writes, this server protects nothing Node-RED can reach.**
  Treat flow writes as the highest-risk approvals.

## Residual risks

- **Network reach.** Anyone who can reach `/mcp` has the agent's capabilities. The server adds no
  authentication; it only keeps browsers on other origins out.
- **Approval quality.** The checks narrow what one approved call can do. They cannot stop an
  approver from approving a harmful flow.
- **Secrets in flows.** Secrets in ordinary node properties, debug output or context reach the
  agent and, through it, the model provider.
- **Prompt injection.** Flow content, debug output and statuses are written by people and by
  whatever the flows talk to, and they reach the model.
