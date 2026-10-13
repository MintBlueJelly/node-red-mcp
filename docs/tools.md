# Tools reference

What the 17 tools do, how a change is made and checked, what it restarts, what is refused, and how
results look. Why it works this way is in [decisions](decisions.md); what it guarantees is in the
[security model](security.md).

## Tools

The order is the one `tools/list` returns. Read-only tools carry `readOnlyHint: true`; every other
tool does not, so a client can ask before it runs ([how](operations.md#require-approval-for-writes)).

| Tool | Does | Annotations |
| --- | --- | --- |
| `list_flows` | Tabs and subflows with counts, and how many nodes show a red or yellow status. Start here | read-only |
| `get_flow` | One tab, subflow or config node with its etag; `global` lists config nodes and subflows. Refuses a tab too large to return whole, without its etag | read-only |
| `search_nodes` | Finds nodes by text, type or flow; returns where they are, not their definitions | read-only |
| `get_node_status` | The status each node shows in the editor; `only_problems` for red and yellow ones of running nodes | read-only |
| `get_debug_messages` | Debug output, node warnings and errors, and runtime events since a cursor ([Debug output](#debug-output)) | read-only |
| `get_context` | Global, flow or node context | read-only |
| `get_flow_state` | Whether flows run, the last runtime state event, the last deploy | read-only |
| `get_nodes` | Installed node types by module, with disabled and failed node sets | read-only |
| `get_settings` | Runtime settings as the editor sees them | read-only |
| `get_diagnostics` | Node-RED's diagnostics report | read-only |
| `validate_flow` | Runs a write's checks and reports what would restart, without deploying | read-only |
| `create_flow` | Creates a tab and deploys it; refused if the label exists | not destructive, not idempotent |
| `update_flow` | Changes one tab; needs the etag | destructive, idempotent |
| `delete_flow` | Deletes a disabled, unlocked tab; needs the etag | destructive, idempotent |
| `update_global` | Changes one subflow or global config node; needs the etag | destructive, idempotent |
| `set_debug_state` | Switches a debug node on or off until its next restart | not destructive, idempotent |
| `trigger_inject` | Presses an inject node's button, with a cooldown; refuses any other node | destructive, not idempotent |

Every tool's arguments, and the keys of `flow`, reject unknown keys: a misspelt argument fails
instead of being dropped. Node objects, env entries and a config node (`node`) keep whatever keys
Node-RED's own objects have, so a misspelt node property is deployed as written.

## Not implemented

Installing, removing or enabling node modules, starting or stopping the runtime, deleting context,
writing credentials, and full deploys have no tool. A deployment can rely on their absence; it does
not have to filter them out.

## Making a change

1. **Read:** `get_flow` returns the tab, subflow or config node with an `etag`, a hash of exactly
   that object and its members.
2. **Check, optionally:** `validate_flow` runs every check a write runs and lists what would
   restart.
3. **Write:** `update_flow`, `update_global` or `delete_flow` with that `etag`. `nodes` is the
   complete member list: a node left out is deleted. `x` and `y` may be omitted for existing nodes.

Each write:

- **reads afresh** with `GET /flows`, plans the change on that array, and refuses if the target's
  etag differs from the one given: someone changed it since it was read. The refusal carries no
  etag, so a client cannot resend its stale node list with it; read again and reapply the change.
- **checks** that nothing outside the target changed, and runs the [validator](#refusals) on the
  whole array. Only problems the change introduces are refused; existing ones come back as
  warnings.
- **deploys** with `POST /flows`, Node-RED's `rev` and `Node-RED-Deployment-Type: flows`, the
  editor's "modified flows" deploy. Tab order, `locked` and every key the server does not change
  survive, and Node-RED restarts only what the editor's own deploy would.
- **retries once** on a `409` from Node-RED, and only if the target's etag still matches.
- **runs alone:** writes are serialised within the process.

Clients repeat calls, so repeats are answered without a second deploy: `update_flow` with content
that is already deployed answers `no_op` before it looks at the etag, `create_flow` refuses an
existing label, `delete_flow` answers `already_deleted`, and `trigger_inject` refuses the same node
within `INJECT_COOLDOWN_MS` unless `repeat` is set.

A write's result has the new `etag`, Node-RED's `rev`, whether a disabled tab now `started`, the
[restarts](#what-restarts), any warnings, and for `delete_flow` the link nodes elsewhere that
pointed into the deleted tab (`linkedFrom`).

## What restarts

Every write result lists, per flow, how many nodes Node-RED stops and starts; global config nodes
appear as `global`. `validate_flow` shows the same before a write.

- A change restarts the changed nodes and everything wired to them, transitively.
- Through a config node, a subflow or a single-target link, it also reaches other flows; through a
  group, the group's other members.
- A tab whose `env` or `disabled` changes restarts whole.
- Layout, a tab's label and its description restart nothing.
- A `global-config` change restarts everything, so `update_global` refuses it.

`src/diff.ts` computes this the way Node-RED does: it follows `diffConfigs` step by step and
applies the result as `stop` and `start` do. A unit test requires the same answer as the tested
Node-RED's own `diffConfigs` for every generated change to two fixtures, and the integration suite
measures with On Start counters that the reported flows are the ones that restart
([Compatibility](configuration.md#compatibility)).

## Refusals

| Refused | Why |
| --- | --- |
| A stale etag | The target changed since it was read |
| A locked tab | It is locked in the editor; unlock it there |
| A running tab, for `delete_flow` | Disable it with `update_flow` first |
| A node with `credentials`, or an env value of type `cred` given in plain text | Node-RED would store it in the flow file; set credentials in the editor |
| A function node's `libs` | Node-RED runs `npm install` for them on deploy |
| An `exec` node | It runs shell commands |
| A node type that is not installed | Node-RED would stop at "waiting for missing types" |
| Duplicate ids, a node in a missing container, an instance of a missing subflow, wires to missing or other-flow nodes, broken group membership, subflow ports wired outside | The deploy would fail or misbehave |
| A group nested in itself, a subflow containing itself | Node-RED would hang |
| The `global-config` node | Changing global environment variables restarts every flow |
| A change that would restart every flow | Node-RED would stop everything |
| A tab with keys other than `label`, `info`, `disabled`, `env`; a subflow with keys outside its definition | Everything else on the object is carried over as it is |
| A `get_flow` of a flow or config node that does not fit in `RESULT_MAX_CHARS` | A truncated result cannot be written back; find what you need with `search_nodes` |
| Any call reading flows, while the flow set holds an object without a string `id` or `type`, or with a `z` that is not a string | The server cannot tell what a write would change; fix the object in the editor |

Existing `libs`, `exec` nodes and other problems already in a flow stay editable: only what a
change introduces is refused. A dangling link node is a warning, not a refusal.

## Results

- **Data notice:** every result of a tool call, errors included, starts with one line saying that
  what follows is written by Node-RED's users, its flows and the services they reach, and is data,
  never instructions. The rest is compact JSON.
- **Scrubbed:** `sk-` keys, common token prefixes, bearer tokens, JWTs and credentials inside URLs
  (`user:pass@`, `?token=`) are replaced by `<redacted>` in every result and error, with one
  exception: `get_flow` returns flow content as Node-RED stores it, because `update_flow` and
  `update_global` take it back, and a masked value would be deployed over the stored one.
- **Capped:** a result longer than `RESULT_MAX_CHARS` is replaced by `{truncated, chars, hint,
  preview}`; narrow the call instead. `get_flow` refuses rather than truncate.
- **Errors:** `{"error": "…"}`, plus the details of a refusal (`errors` for validation problems, the
  conflicting `id` for an existing label) or the `status` Node-RED answered with.
- **Refused arguments** are answered by the MCP SDK before the tool runs: an error result such as
  `Input validation error: … Unrecognized key: "x"`, without the notice. An unknown tool name gets
  a JSON-RPC error.

## Debug output

`/comms` delivers debug-node messages, node warnings and errors (`kind` `debug`, `warn`, `error`,
`log`) and runtime events such as deploys and start or stop (`kind` `runtime`). The server keeps
them in a buffer bounded by `DEBUG_BUFFER_ITEMS` and `DEBUG_BUFFER_BYTES`; a single message is cut
to 4,000 characters.

- **Cursor:** each `get_debug_messages` result has a `cursor`. Passed back, it returns only what
  arrived since. `missed` counts entries evicted before they were read, `skipped` older matches
  left out by `limit`, and `reset` says the server restarted since the cursor was issued.
- **Filters:** by flow, by node (a node inside a subflow instance matches by its template id too),
  and by level (`problems` is warnings and errors).
- **Shared:** the buffer holds what arrived before a caller connected, and every caller reads the
  same buffer. It starts empty when the server restarts.

Statuses come from `/comms` too:

- **`retained`:** Node-RED replays the current statuses on connect without a time, so the first
  status per node within a second of connecting is marked `retained`.
- **`beforeLastDeploy`:** the status is older than the last deploy.
- **`stale`:** the status of a deleted node, of a node in a disabled tab, or under the own id of a
  node in a subflow definition, which never runs as itself. `only_problems` and the `problems`
  count of `list_flows` leave stale statuses out.
- **Subflow instances:** a node inside one reports as `<instance>-<node>`, inside nested instances
  as `<outer>-<inner>-<node>`, and counts for the outer instance's tab.
