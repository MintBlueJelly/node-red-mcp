# Operations

Tasks for running the server: deploy it, restrict access, connect clients, require approval,
upgrade, and troubleshoot. Every variable and endpoint is in the
[configuration reference](configuration.md).

## Deploy

You need Node-RED reachable from the server, and, where `adminAuth` is on, an Admin API token with
the [permissions the tools use](configuration.md#node_red_token).

```yaml
services:
  node-red-mcp:
    image: ghcr.io/mintbluejelly/node-red-mcp:X.Y.Z
    environment:
      NODE_RED_URL: http://nodered:1880 # Node-RED's service name and port
      NODE_RED_TOKEN: ${NODE_RED_MCP_TOKEN}
    ports:
      - 127.0.0.1:8080:8080
    read_only: true
```

- **One replica.** The debug buffer, the statuses and the write queue live in the process.
- **Memory:** a limit of about 512 MiB fits the image's heap cap ([Image](configuration.md#image)).
- **Health:** probe `/healthz`. It never calls the Admin API, and reports whether `/comms` is
  connected without failing while it is not.
- **Pin by digest** from the release notes, or by the `X.Y.Z` tag.

## Restrict access to `/mcp`

`/mcp` has no authentication: whoever reaches it can deploy flows, and flows can run JavaScript in
Node-RED. Keep it reachable only by the clients that should use it:

- **Locally:** publish the port on `127.0.0.1` only, as above.
- **In a cluster:** no public route to the server; a network policy that admits only the MCP
  gateway or the clients.
- **Through a gateway:** one that authenticates its users and forwards to the server.

`ALLOWED_ORIGINS` is not access control. It only lets web pages on the listed hosts call `/mcp`
from a browser, for a browser-based MCP client.

## Connect a client

| Client | Set-up |
| --- | --- |
| Claude Code | `claude mcp add --transport http --scope user node-red http://127.0.0.1:8080/mcp` |
| Cursor | In `.cursor/mcp.json`: `{"mcpServers": {"node-red": {"url": "http://127.0.0.1:8080/mcp"}}}` |
| VS Code | In `.vscode/mcp.json`: `{"servers": {"node-red": {"type": "http", "url": "http://127.0.0.1:8080/mcp"}}}` |

Gateways that allowlist tools by name can rely on the names: they change only in a major release
([Tools](tools.md#tools)).

## Require approval for writes

The server marks its read-only tools `readOnlyHint: true` and every other tool not. Configure the
client to ask before tools that are not read-only, or allow the read-only tools by name and leave
the rest to the prompt. Treat `create_flow`, `update_flow` and `update_global` as the highest-risk
approvals: a flow can run any JavaScript in Node-RED ([Code](security.md#code)).

## Upgrade this server

1. Read the release notes and the changelog; a major version means a breaking change
   ([what counts](../CONTRIBUTING.md#commits-and-releases)).
2. Optionally verify the signature ([Image](configuration.md#image)).
3. Move the pinned digest or tag, and restart. The debug buffer starts empty; statuses come back
   from Node-RED's replay.

## Upgrade Node-RED

The server is tested against one Node-RED release ([Compatibility](configuration.md#compatibility)).
Upgrade Node-RED to a release this server has moved to. Against another release, writes work, but
what the results say restarts, and the validator's checks, are unproven for it.

## Troubleshoot

| Symptom | Cause and fix |
| --- | --- |
| The server exits at startup with `node-red-mcp: …` on stderr | A variable did not parse; the message names it |
| `/healthz` shows `"connected": false` | `/comms` is down. The log has `comms` lines: `auth-failed` means a wrong token; repeated reconnects mean Node-RED is unreachable from the server |
| Tools answer `Node-RED did not answer …` | Node-RED is unreachable, or slower than `NODE_RED_TIMEOUT_MS` |
| Tools answer `Node-RED answered … with 401` or `403` | The token is missing, wrong, or lacks a permission ([`NODE_RED_TOKEN`](configuration.md#node_red_token)) |
| A browser-based client gets `403` | Its page's host is not localhost; add it to `ALLOWED_ORIGINS` |
| A write answers "the flow changed since you read it" | Someone deployed in between; read with `get_flow` and apply the change again |
| `get_debug_messages` misses messages | The buffer is full (`missed` in the result); raise `DEBUG_BUFFER_ITEMS` or `DEBUG_BUFFER_BYTES`, or read more often |
| `get_flow` answers that the flow is too large | Raise `RESULT_MAX_CHARS` if the client can take it, or find nodes with `search_nodes` and change the flow in the editor |
