# node-red-mcp

[![Release](https://img.shields.io/github/v/release/MintBlueJelly/node-red-mcp?sort=semver)](https://github.com/MintBlueJelly/node-red-mcp/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/MintBlueJelly/node-red-mcp/release.yml?branch=main&label=CI)](https://github.com/MintBlueJelly/node-red-mcp/actions/workflows/release.yml)
[![Node-RED](https://img.shields.io/badge/Node--RED-5.0.8-blue)](docs/configuration.md#compatibility)
[![Platforms](https://img.shields.io/badge/platforms-amd64%20%7C%20arm64-lightgrey)](docs/configuration.md#image)
[![License](https://img.shields.io/github/license/MintBlueJelly/node-red-mcp)](LICENSE)

**An MCP server for authoring and troubleshooting Node-RED flows** that deploys like the editor
does, and tells you what each change restarts before and after.

It reads and writes flows through the Admin API, and reads node status, debug output, node
warnings and errors, and runtime events through the editor's WebSocket. It serves Streamable HTTP,
statelessly, on `:8080/mcp`.

```
ghcr.io/mintbluejelly/node-red-mcp:<version>
```

## Ask your agent

> Which nodes are red right now, and what did they log?

> Add a retry to the HTTP request in the "Ingest" flow, and tell me what it restarts.

> Press the "probe" inject node and show me the debug output it produces.

## What it does

- **Deploys like the editor:** a "modified flows" deploy with Node-RED's `rev` guard, so tab order,
  locks and every key the change does not touch survive, and only the changed nodes and what is
  wired to them restart. [Making a change](docs/tools.md#making-a-change)
- **Says what restarts:** every write, and `validate_flow` before one, lists the flows where nodes
  restart, computed the way Node-RED computes it.
  [What restarts](docs/tools.md#what-restarts)
- **Refuses lost updates:** a write needs the etag of the flow it read, and a refusal never hands
  out a new one. [Making a change](docs/tools.md#making-a-change)
- **Sees what the editor sees:** node status, debug output and runtime events, with a cursor for
  "what happened since". [Debug output](docs/tools.md#debug-output)

## What it will not do

- **Install modules, stop the runtime, delete context, write credentials or deploy in full.**
  There are no tools for these; a deployment can rely on their absence.
  [Not implemented](docs/tools.md#not-implemented)
- **Deploy a function node's `libs` or an `exec` node**, which would run `npm install` or shell
  commands. Ones that already exist stay editable. [Refusals](docs/tools.md#refusals)
- **Change the global environment**, which restarts every flow.

The exception, labelled as such: a flow write can still run JavaScript in Node-RED, through
function nodes. Whoever may write flows through this server may run code there.
[Code](docs/security.md#code)

## Quick start

Add the server next to Node-RED in your `compose.yaml`:

```yaml
services:
  node-red-mcp:
    image: ghcr.io/mintbluejelly/node-red-mcp:X.Y.Z
    environment:
      NODE_RED_URL: http://nodered:1880 # Node-RED's service name and port
      NODE_RED_TOKEN: ${NODE_RED_MCP_TOKEN} # where Node-RED's adminAuth is on
    ports:
      - 127.0.0.1:8080:8080
```

Then connect a client, for example Claude Code:

```sh
claude mcp add --transport http --scope user node-red http://127.0.0.1:8080/mcp
```

`/mcp` has **no authentication**: keep it on loopback or behind a gateway
([how](docs/operations.md#restrict-access-to-mcp)). Other clients, approval settings and
troubleshooting are in [operations](docs/operations.md).

## Documentation

| If you want to… | Read |
| --- | --- |
| Deploy, connect, upgrade or troubleshoot it | [Operations](docs/operations.md), [Configuration reference](docs/configuration.md) |
| Know what your agent can do and why a change was refused | [Tools reference](docs/tools.md) |
| Decide whether to trust it with your Node-RED | [Security model](docs/security.md), [SECURITY.md](SECURITY.md) |
| Know why it is built this way | [Decisions](docs/decisions.md) |
| Contribute or release | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Licence

[MIT](LICENSE). `src/diff.ts` follows the algorithm of `diffConfigs` and `diffNodes` in Node-RED's
`@node-red/runtime`, which is licensed under the Apache License 2.0. To report a vulnerability, see
[SECURITY.md](SECURITY.md).
