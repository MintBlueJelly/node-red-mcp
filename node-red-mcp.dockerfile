# Version comes from release-please (.github/workflows/release.yml), which stamps package.json.
# Node runs the TypeScript sources directly (built-in type stripping); there is no build step.
# The base image is pinned by digest (multi-arch index); Dependabot proposes moving it.

FROM docker.io/node:24-alpine3.24@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: nothing in the production tree needs an install script, so none gets to run.
RUN npm ci --omit=dev --ignore-scripts

FROM docker.io/node:24-alpine3.24@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1
WORKDIR /app
# The entrypoint is node; the package managers would only be something more to exploit.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
COPY --from=deps /app/node_modules ./node_modules
COPY package.json LICENSE ./
COPY src ./src

# Stateless serving builds a server per request, and the debug buffer holds up to
# DEBUG_BUFFER_BYTES, so memory swings with load. The heap cap keeps V8 collecting before the
# container limit; keep that limit about 1.5× the cap (e.g. 512 MiB).
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=320

# The Node base image ships a `node` user at UID/GID 1000.
USER 1000:1000
EXPOSE 8080
# ENTRYPOINT, not CMD: a runner supplying arguments appends to an entrypoint. Against a CMD-only
# image those arguments replace the command, and the container dies with "exec: ... not found".
ENTRYPOINT ["node", "/app/src/main.ts"]
