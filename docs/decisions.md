# Decisions

Why the server is built the way it is, and what was considered instead. Each entry is current; a
reversed decision is rewritten, not appended. The security reasoning in detail is in
[security.md](security.md).

## 1. Its own code, not a wrapper

- **Decision:** the tools are written here, against Node-RED's Admin API and `/comms`.
- **Why:** up to 1.1.0 this image wrapped a third-party npm package, which could not read a single
  flow and had no access to node status or debug output.
- **Rejected:** wrapping or forking an existing Node-RED MCP package.

## 2. One write path: the editor's modified-flows deploy

- **Decision:** every write reads the whole flow array, swaps the target objects in place, and
  deploys it with `POST /flows`, Node-RED's `rev` and `Node-RED-Deployment-Type: flows`.
- **Why:** it is what the editor does. Node-RED restarts only what changed and what is wired to it,
  rejects the deploy if someone deployed in between, and every object the server did not mean to
  change goes back as it was read.
- **Rejected:** `PUT /flow/:id`, which looks like the obvious call: it moves the edited tab to the
  end of the tab order, drops `locked` and any other key the body omits, and has no `rev` check, so
  it overwrites whatever someone deployed in between. A full deploy, which restarts everything.

## 3. Restart scope computed the way Node-RED computes it

- **Decision:** `src/diff.ts` follows Node-RED's `diffConfigs` and `diffNodes` step by step, plain
  objects and their key coercion included, and applies the result as Node-RED's `stop` and `start`
  do.
- **Why:** an agent and its approver need to know which flows a write restarts, and only Node-RED's
  own rules give the right answer through config nodes, subflows, link nodes and groups.
- **Proof:** a differential test against the tested Node-RED's `diffConfigs` over every generated
  change, and an integration test that measures restarts with On Start counters.
- **Rejected:** an estimate such as "the tab and its config nodes", which is wrong whenever a
  config node, a subflow or a link reaches another tab.

## 4. Etags per object, and refusals without one

- **Decision:** a write needs the etag of its target, a hash of the object and its members. A
  refusal never returns the current etag, and a `get_flow` too large to return whole returns
  none.
- **Why:** the etag stops a write from overwriting what someone changed since the read. A client
  handed the current etag with a refusal resends its stale node list with it, and the write
  deletes what the other person added; the same goes for a truncated node list.
- **Rejected:** Node-RED's `rev` alone, which covers the whole flow set, so an unrelated deploy
  elsewhere would refuse every write.

## 5. `/comms` for status and debug output, in one process

- **Decision:** one long-lived WebSocket to the editor's `/comms` subscribes to statuses, debug
  output and runtime notifications; debug output goes into a buffer bounded by count and bytes,
  read with cursors.
- **Why:** `/comms` is the only place Node-RED publishes node status and debug output, and it does
  so without a rate limit.
- **Consequence:** the buffer and the statuses live in the process. Run one replica; after a
  restart the buffer starts empty, and Node-RED's replay restores the statuses.

## 6. Stateless HTTP, no build step

- **Decision:** Streamable HTTP without sessions, every request served by a fresh MCP server over
  the shared process state; TypeScript run by Node directly.
- **Why:** gateways open a session for every health check, so session state would only pile up or
  be lost on restart; without a build, the image runs exactly the sources that were reviewed.
- **Rejected:** stdio (one client, no multiplexing), sessionful HTTP, a compile step.

## 7. No authentication on `/mcp`

- **Decision:** the server does not authenticate its clients. It refuses requests whose `Origin` is
  not localhost or listed in `ALLOWED_ORIGINS`.
- **Why:** access belongs to the network boundary or to an authenticating gateway in front of it.
  The `Origin` check is a different matter: without it, any web page could reach `/mcp` through
  DNS rebinding, and the MCP specification requires it.
- **Rejected:** a built-in bearer token; checking `Host` too, which would break every gateway and
  sidecar that dials the server by service name while adding nothing against browsers, which
  always send `Origin` on a `POST`.

## 8. Strict input schemas

- **Decision:** every tool's arguments, and the keys of `flow`, reject unknown keys; node objects,
  env entries and config nodes stay open, because their keys are Node-RED's.
- **Why:** a schema that strips unknown keys turns a misspelt optional argument on a write into a
  silent `no_op`, and the agent believes it changed something.
- **Rejected:** the default stripping schema.

## 9. Every result scrubbed, except `get_flow`

- **Decision:** results and errors pass through `scrub()`, which masks common key and token shapes;
  `get_flow` returns flow content as Node-RED stores it.
- **Why:** debug output, context and error text carry whatever the flows and the services they
  call put there. `get_flow` is different: `update_flow` and `update_global` take its content back,
  and a masked value would be deployed over the stored secret.
- **Rejected:** scrubbing `get_flow` and restoring masked values on write, which needs a reliable
  way to find each masked value again in an arbitrary node list; scrubbing nothing.

## 10. Absent rather than refused

- **Decision:** installing, removing or enabling modules, starting or stopping the runtime,
  deleting context, writing credentials and full deploys have no tool and no client call; deployed
  flows may not introduce `libs` or `exec` nodes.
- **Why:** a deployment can rely on an absence without filtering anything; a refusal inside a tool
  would be one more rule to keep right.
- **Rejected:** offering them behind the approval prompt.

## 11. Tool names fixed by a snapshot

- **Decision:** `test/tools.snapshot.txt` lists the tool names; any change fails the tests.
- **Why:** deployments allowlist tools by name, and an allowlist silently withholds a renamed tool.
- **Rejected:** a search mode that puts every tool behind one name, which defeats those allowlists;
  17 tools fit any client's tool list.

## 12. No Node-RED version check

- **Decision:** the server runs against whatever Node-RED answers; the tested version is the
  `node-red` devDependency, moved together with the deployed runtime.
- **Why:** this server's deployments run one known Node-RED, and moving the test runtime with it
  keeps the restart-scope proof current.
- **Rejected:** refusing untested versions, which would stop every tool on the day the runtime
  moves ahead of this server.

## 13. Biome, strict TypeScript

- **Decision:** Biome formats, lints and orders imports; `tsc --noEmit` in strict mode is the type
  gate.
- **Why:** one tool and one configuration, independent of the TypeScript compiler.
- **Rejected:** Prettier with ESLint; conventions without a tool.

## 14. release-please, a hard-coded image name, the digest in the release notes

- **Decision:** Conventional Commits drive versions through a release pull request, continuing from
  2.0.3; the image name is written into the workflow; each release's notes carry the image
  reference with its digest.
- **Why:** deployments pin the image by digest and clients depend on tool names, so the version is a
  contract and the release pull request is a review point. An image name derived from the
  repository name would silently publish to a new package after a rename.
- **Rejected:** bumping `version` by hand, which a forgotten bump turns into a release that never
  happens; tag-only releases without a changelog.
