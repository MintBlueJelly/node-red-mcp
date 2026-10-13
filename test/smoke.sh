#!/usr/bin/env bash
# Runs the image as a cluster would: read-only root filesystem, no capabilities, no privilege
# escalation, and NODE_RED_URL pointing nowhere, because the server must serve MCP while Node-RED is
# unreachable. Then an MCP initialize, and a web page on another origin, which must get 403.
# Usage: test/smoke.sh <image> [docker|podman]
set -euo pipefail
image=$1
engine=${2:-docker}
name=node-red-mcp-smoke
trap '"$engine" logs "$name" 2>/dev/null || true; "$engine" rm -f "$name" >/dev/null 2>&1 || true' EXIT
"$engine" run -d --name "$name" --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:18080:8080 -e NODE_RED_URL=http://127.0.0.1:1 "$image" >/dev/null
healthy=false
for _ in $(seq 1 30); do
  if curl -sf http://127.0.0.1:18080/healthz >/dev/null; then healthy=true; break; fi
  sleep 1
done
[ "$healthy" = true ] || { echo "/healthz did not answer within 30 s"; exit 1; }
initialize='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}'
out=$(curl -s -X POST http://127.0.0.1:18080/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$initialize")
printf '%s\n' "$out" | head -c 2000
printf '%s' "$out" | grep -q '"serverInfo"' || { echo "no initialize response from the server"; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:18080/mcp \
  -H 'Origin: http://attacker.example' \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$initialize")
[ "$code" = 403 ] || { echo "a foreign Origin got $code, not 403"; exit 1; }
echo "smoke test passed"
