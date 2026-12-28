# AGENTS.md

VS Code extension (Linux and macOS) listing git projects, their worktrees and the terminals open in them, including those running coding agents.

## Layers (`src/`)

- `domain/`: pure types and rules (worktrees, projects, agents, sidebar model). POSIX paths only.
- `application/`: use cases, `SidebarService` and the ports (interfaces) they need, in `application/ports.ts`.
- `infrastructure/`: adapters implementing the ports (git CLI, Git extension, `ps`/`lsof`/`/proc`, VS Code terminals, state, settings).
- `entrypoints/`: composition root `extension.ts`, tree provider, commands and pollers.

## Dependency rule

- `domain` imports only from `domain`; no `vscode`, no `node:*`, no package.
- `application` imports only `domain` and `application`; no `vscode`, no `node:*`, no package.
- `infrastructure` may import `domain`, `infrastructure`, `application/ports.ts` and `application/errors.ts`, plus `node:*`, `vscode` and packages, never `entrypoints`. Inside `infrastructure`, each subpackage (`exec`, `fs`, `git`, `process`, `vscode`) may import only itself and `exec` as the shared subprocess runner.
- `entrypoints` other than `extension.ts` may import `domain`, `application`, `entrypoints`, `vscode`, `node:*` and packages, never `infrastructure`.
- `entrypoints/extension.ts` is the composition root and may import anything.

No `src/` file may import from outside `src/`, relative imports must resolve, and runtime imports in `src/` must stay acyclic (type-only imports aside). Check it with `npx vitest run test/architecture.test.ts`; it also runs in `npm test`.

## Exemplar vertical slice

Follow `AddProject` when adding a feature: `src/domain/worktree.ts` -> `src/application/useCases/addProject.ts` -> `GitGateway` port (`src/application/ports.ts`) <- `src/infrastructure/git/gitCli.ts` -> `src/entrypoints/vscode/commands.ts`.

## Conventions

- No `any` in `src/`. Subprocesses only through `execFile` with an argument array, a timeout and a `maxBuffer`.
- Comments explain why, not what.
- `@types/vscode` is pinned to exactly `1.140.0`; `engines.vscode` is `^1.141.0`; no runtime `dependencies`.

## Environment

Node 24 (the version CI uses).

```bash
npm ci && npm run ci            # lint, typecheck, knip, build and test
npm run test:coverage           # tests with lcov coverage for SonarCloud
npm run package                 # builds the .vsix
bash scripts/make-fixture.sh    # demo repo with two worktrees in .fixtures/ (launch config "Run Extension (demo fixture)")
npm run build:e2e               # compiles the E2E launcher and suite into dist-e2e/
npm run test:e2e                # builds, then runs the E2E suite in a real VS Code (needs a display; headless Linux: xvfb-run -a npm run test:e2e)
```

## Agent hooks

Project hooks run `scripts/agent-check.sh` automatically; the CI gate (`npm run ci`) remains the source of truth.

```bash
bash scripts/agent-check.sh --file src/domain/agents.ts   # ESLint on the given files only
bash scripts/agent-check.sh                               # full gate (npm run ci)
```

- `--file` ignores paths outside `src/` and `test/`, unsupported extensions and missing files, and exits 0 when nothing is left to check.
- Claude Code (`.claude/settings.json`): `PostToolUse` on `Edit|Write` runs `--file` with a 30s timeout and exits 2 with the ESLint output on failure; `Stop` runs the full gate with a 300s timeout and blocks stopping on failure.
- OpenCode (`.opencode/plugins/agent-check/index.ts`, plugin V2): `execute.after` runs `--file` for `edit`, `write` and `patch` and appends the failure to the tool result; `experimental.idle` runs the full gate only for sessions that edited the repo, wakes the session with the failure via `session.synthetic` up to 3 consecutive times, and never runs for read-only tools. The plugin is ignored by the repo's ESLint and VSIX.

## Releasing

- Prerequisite: a Trusted Publishing policy on the VS Code Marketplace publisher `bruno-oliveira-812` for repo `bruno303/agents-screen` and workflow `.github/workflows/release.yml`. No Marketplace secret or PAT is stored in GitHub.
- Flow: write changes under `## [Unreleased]` in `CHANGELOG.md`, merge to `main`, then run Actions -> Release -> Run workflow. Leave the version empty to bump the patch of the highest of the latest `v*` tag and `package.json` version, or pass an explicit `X.Y.Z` greater than that base. CLI: `gh workflow run release.yml` or `gh workflow run release.yml -f version=0.3.0`.
- The workflow runs CI + E2E, injects the version into the VSIX without modifying `package.json` in the repo, publishes via OIDC, and creates/pushes the `vX.Y.Z` tag plus the GitHub Release with notes from the changelog.

## Static analysis

- `npm run lint` runs ESLint with typescript-eslint's `strictTypeChecked` rules over `src` and `test`, resolved through `projectService`.
- `npm run typecheck` enables `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`, `noUncheckedSideEffectImports` and `verbatimModuleSyntax`.
- `npm run knip` reports unused files, exports, types and dependencies.

## Tests

- CI runs `npm run test:coverage` and sends the analysis and LCOV report to SonarCloud (`sonar-project.properties`). Coverage has no Sonar source exclusions and measures all `src/**/*.ts`. Forks and Dependabot PRs skip the Sonar steps because they receive no `SONAR_TOKEN`.
- Tests for VS Code-facing entrypoints and infrastructure use the shared `vscode` stub and fakes; real VS Code behavior (tasks, the Git extension, terminals) remains covered by the E2E.
- `npm test` runs without VS Code: `test/bundle.test.ts` loads the built bundle against a stubbed `vscode`.
- The E2E (`test/e2e/`) runs in a real VS Code, downloaded on first run, and reaches the extension through `TestApi`, exported only under `ExtensionMode.Test`. PR and release CI run it on Linux with VS Code 1.141.0 and stable; the separate macOS workflow runs verify and E2E on pushes to main, nightly and manually. Anything that depends on VS Code's own behaviour (tasks, the Git extension, terminals) needs an E2E case; a stub proves nothing about it.
- macOS `ps`/`lsof` parsing is covered by fixtures and the macOS CI job.

## Validation

- Automatic validation means executing the flows in `VALIDATION.md` in a real VS Code window, driven through the `windows-mcp` MCP server on the Windows desktop: open windows-mcp, load VS Code with the extension loaded as described in `VALIDATION.md`, then execute the validation flows.
- Each flow lists its actions and expected results. A flow passes only when every expected result is observed in the UI; unit tests, E2E output and logs are not evidence for a flow.
- Run the flows affected by the change, or all flows for a release or a full validation. Report each flow as PASS, FAIL or SKIP with the observed evidence, restore the user's `scripts.json` and VS Code settings the flows touch, and release windows-mcp desktop control when done.
- Update `VALIDATION.md` whenever a user-visible flow or expected result changes.
