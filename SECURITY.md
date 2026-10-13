# Security policy

## Supported versions

Security fixes go into the latest release only. Upgrade to the newest `X.Y.Z` tag to receive them.

## Reporting a vulnerability

Report privately through GitHub:
[open a security advisory](https://github.com/MintBlueJelly/node-red-mcp/security/advisories/new).
Do not open a public issue for a vulnerability.

Please include:

- the server version (image tag) and the Node-RED version;
- the tool calls or requests that show the problem, with real secrets, flow content and personal
  data removed;
- what you expected and what happened.

This is a one-maintainer project: responses are best effort. Confirmed issues are fixed in a
release, and the advisory is published with it.

## Scope

- **In scope:** this server and its container image. Examples: a write that changes more than its
  target or deploys without the etag check; a refused node, module or credential written anyway; a
  web page on another origin reaching `/mcp`; a secret shape the documentation says is scrubbed
  reaching the agent.
- **Out of scope:**
  - Node-RED itself; report those to the
    [Node-RED project](https://github.com/node-red/node-red/security).
  - Behaviour the [security model](docs/security.md) lists as a limit, such as function nodes
    running JavaScript in Node-RED, flow content returned unscrubbed by `get_flow`, or `/mcp` having
    no authentication.
