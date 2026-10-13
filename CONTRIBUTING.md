# Contributing

## Before you start

- [AGENTS.md](AGENTS.md) lists the invariants every change must keep, and the code layout.
- [docs/security.md](docs/security.md) explains why they exist; [docs/decisions.md](docs/decisions.md)
  records the design decisions and the alternatives rejected.
- [Code style](#code-style) and [Documentation](#documentation) below are the rules for changes.

## Set up

You need the Node version that `engines` in `package.json` names.

```sh
npm ci
```

Node runs the `.ts` sources directly; there is no build step.

## Check

| Command | Does |
| --- | --- |
| `npm run check` | Everything CI checks: format, lint, imports, types, unit tests. Run it before every commit |
| `npm run format` | Formats, sorts imports and applies safe lint fixes in place |
| `npm run format:check` | Formatting only, no writes |
| `npm run lint` | Lint only |
| `npm run test:integration` | The integration suite (below) |

## Run locally

```sh
NODE_RED_URL=http://127.0.0.1:1880 npm start
```

All variables are in the [configuration reference](docs/configuration.md#environment).

## Integration tests

```sh
npm run test:integration
```

- **What runs:** the suite starts the Node-RED pinned in `devDependencies` and this server as child
  processes, seeds flows built to show what restarts (each tab has On Start counters), and drives
  the tools through a real MCP client. It needs no container and takes about a minute.
- **What it proves:** the write path against the real runtime (what restarts, what survives,
  credentials included, what is refused), `/comms` capture and recovery, and the HTTP surface.
- **SIGSTOP:** one test pauses Node-RED to prove the heartbeat watchdog; it is skipped on Windows.
- **CI:** `.github/workflows/release.yml` runs the suite on every push to `main` and every pull
  request, before a release, and weekly. The suite drives the server from source, not the image;
  `test/smoke.sh` runs the image.

## Move to a new Node-RED release

The `node-red` devDependency is the runtime the tests prove the design against, the differential
test included. Keep it at the version that is deployed, and move it together with the deployed
runtime; Dependabot leaves it alone for that reason.

1. **Diff the release against the tested one:** `diffConfigs` and `diffNodes` in
   `@node-red/runtime/lib/flows/util.js`, and how `stop` and `start` in
   `@node-red/runtime/lib/flows/index.js` apply a diff. `src/diff.ts` follows them step by step.
2. **Check the surfaces the server uses:** the Admin API routes in `src/nodered.ts`, the `/comms`
   topics and message shapes in `src/comms.ts`, and the node types the validator refuses
   (`src/validate.ts`).
3. **Move the devDependency** and run `npm run check` and `npm run test:integration`. The
   differential test (`test/diff.test.ts`) and the restart measurements
   (`test/integration/scope.test.ts`) must both pass.
4. **Update** [configuration.md § Compatibility](docs/configuration.md#compatibility).

## Pull requests

- **Fill in the [pull request template](.github/pull_request_template.md).**
- **Update the documents in the same pull request** ([Documentation](#documentation)).
- **Call out user-facing changes in the description:**
  - a tool's name, title, description, input schema or annotations
  - an environment variable
  - the log-line format
  - an output a client parses

## Commits and releases

Versioning is [SemVer](https://semver.org), driven by
[Conventional Commits](https://www.conventionalcommits.org) through release-please.

- **CI:**
  - Every push to `main` and every pull request to it runs `biome ci`, the typecheck, the unit
    tests and the [integration suite](#integration-tests); a weekly run repeats them. Pull
    requests also build the image, run `test/smoke.sh` against it, and build it for both platforms
    without pushing it.
  - Dependabot keeps the actions (pinned by commit SHA), npm dependencies and the base image digest
    current. It skips `node-red` ([above](#move-to-a-new-node-red-release)) and major versions of
    `node` and `@types/node`: a Node major upgrade changes the runtime, so it is made by hand,
    together with `engines` in `package.json`.
- **Releases:**
  - On `main`, release-please keeps a release pull request open. It carries the next version, the
    changelog (`CHANGELOG.md`) and the version in `package.json`.
  - Merging it tags `vX.Y.Z` and creates a GitHub release.
  - The same run then checks out the tagged commit, builds the image, smoke-tests it, builds it
    for `linux/amd64` and
    `linux/arm64` with an SBOM and provenance, pushes it under the tags listed in
    [Image](docs/configuration.md#image), signs it with cosign, and appends the image reference
    with its digest to the release notes.
- **The release pull request's checks wait for approval.** GitHub Actions opens it, so GitHub
  holds its workflow runs until a maintainer approves them on the pull request. It changes only
  the changelog, `package.json`, `package-lock.json` and the release manifest, so it can be merged
  without them.
- **Repository setting:** "Allow GitHub Actions to create and approve pull requests" must be on.

The commit type decides the release:

| Commit | Release |
| --- | --- |
| `docs`, `chore`, `test`, `refactor`, `style`, `build`, `ci`, and any type not listed here | none on its own |
| `fix`, `perf`, `revert` | patch |
| `feat` | minor |
| any type with `!` (`feat!`, `fix!`), or a `BREAKING CHANGE:` footer | major |

Nothing checks commit messages automatically. Check the type before merging. Dependabot's prefixes
follow the table: runtime dependencies and the base image release a patch, everything else nothing.

- **Breaking** means anything a deployment or client depends on:
  - a tool removed or renamed
  - an incompatible input-schema change
  - an environment variable renamed or removed
  - `/healthz` or the port changed
  - a stricter default
  - an incompatible change to the log-line format
- **A `Release-As: X.Y.Z` footer** pins the next version explicitly.

## Code style

Biome formats, lints and sorts imports (`biome.json`); `tsc --noEmit` in strict mode is the type
gate. The formatter decides layout (`biome.json`). These rules need judgement:

- **Strings are never broken to fit the width.** Tool descriptions and error messages stay single
  literals. A body that wraps from its `if`, `for` or `while` line gets braces.
- **TypeScript:** only erasable syntax (Node strips the types); explicit `.ts` import extensions
  and `import type`; exported functions declare their return type; no `any` and no non-null `!` in
  source. Narrow untyped JSON with the helpers in `src/values.ts`, not with casts.
- **Naming:** `camelCase`, `UPPER_SNAKE` for constant tables, `PascalCase` for types.
  `snake_case` only on the wire (MCP argument keys), destructured to `camelCase` on entry; Node-RED's
  own keys (`z`, `wires`, `_alias`) keep their spelling.
- **Tool names are `verb_noun`**, read-only ones starting `get`, `list`, `search` or `validate`.
  Names stay within 25 characters, because gateways prefix them (`test/server.test.ts` checks).
  Every tool carries a title and annotations, and its description says when to use it and how it
  differs from its siblings. Names are an interface ([AGENTS.md](AGENTS.md#invariants)).
- **Order is alphabetical unless it carries meaning:** where it is user-facing (`TOOLS`, zod schema
  keys), where it mirrors Node-RED (`src/diff.ts` keeps `diffConfigs`' order) or a canonical shape
  (tool definitions: `name, title, description, input, annotations, verbatim, run`).
- **Comments explain why, never what:** the failure avoided, the upstream quirk (named by endpoint
  and behaviour), the tradeoff accepted. `src/diff.ts` names the Node-RED functions it follows,
  because that correspondence is what its test checks. `/** */` documents a contract on an exported
  symbol or interface member; `//` is for everything else. No section banners, no `TODO` without an
  issue, no review-finding IDs.
- **Tests** for a module go in `test/<module>.test.ts`, in the order of the module, named as a
  present-tense claim ("refuses a stale etag, without handing out the current one").
- **Publication hygiene:** nothing about the environments that run this server goes into the
  repository — code, comments, fixtures, documents or commit messages. No hosts, internal domains,
  IPs, local paths, node modules or flow content from a real instance; fixtures use
  `example.test`, `.invalid` and `127.0.0.1`.

## Documentation

Each document has one job, and each fact one home; every other mention links to it.

| Document | Holds |
| --- | --- |
| [README.md](README.md) | What it is, what it does and does not do, quick start, client set-up |
| [docs/operations.md](docs/operations.md) | Tasks: deploy, restrict access, connect, approve, upgrade, troubleshoot |
| [docs/configuration.md](docs/configuration.md) | Reference: environment, the token, endpoints, compatibility, image, logs |
| [docs/tools.md](docs/tools.md) | Reference: the tools, making a change, what restarts, refusals, results, debug output |
| [docs/security.md](docs/security.md) | The security model: trust boundaries, guarantees and their limits |
| [docs/decisions.md](docs/decisions.md) | Why it is built this way, and what was rejected |
| [SECURITY.md](SECURITY.md) | Supported versions and private reporting |

- **Describe what the code on `main` does.** Planned work is an issue, not a sentence in a document.
- **Lists that code holds** (tools, keys, refusal codes) live in code; a document names the symbol
  and mirrors at most once.

**Triggers.** A change in the left column updates the documents on the right, in the same pull
request:

| Change | Update |
| --- | --- |
| Log line added or changed | [configuration.md § Logs](docs/configuration.md#logs) |
| CI or release process changed | [Commits and releases](#commits-and-releases) |
| Design decision taken or reversed | [decisions.md](docs/decisions.md) |
| Invariant added, changed or removed | [AGENTS.md § Invariants](AGENTS.md#invariants) and [security.md § Guarantees](docs/security.md#guarantees), in the same change |
| Endpoint, port, timeout or image property changed | [configuration.md](docs/configuration.md) |
| Environment variable added, renamed or removed | [configuration.md § Environment](docs/configuration.md#environment); the quick start if required |
| Admin API call added | [configuration.md § The token](docs/configuration.md#node_red_token) (permissions); [security.md](docs/security.md) if it reads new data or changes the runtime |
| Refusal added or changed | [tools.md § Refusals](docs/tools.md#refusals) |
| Restart-scope rule changed | [tools.md § What restarts](docs/tools.md#what-restarts) |
| Scrub pattern or `verbatim` tool changed | [tools.md § Results](docs/tools.md#results), [security.md § Guarantees](docs/security.md#guarantees) |
| Tested Node-RED version moved | [configuration.md § Compatibility](docs/configuration.md#compatibility) |
| Tool added, renamed or removed; its annotations changed | [tools.md § Tools](docs/tools.md#tools), `test/tools.snapshot.txt`; [security.md](docs/security.md) if it reads new data or changes the runtime |
| Tool description or input schema changed | The pull request description (user-facing); tools.md if the one-line purpose changed |
