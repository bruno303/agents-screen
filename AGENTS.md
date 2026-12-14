# AGENTS.md

VS Code extension (Linux and macOS) listing git projects, their worktrees and the terminals running coding agents.

## Layers (`src/`)

- `domain/`: pure types and rules (worktrees, projects, agents, sidebar model). POSIX paths only.
- `application/`: use cases, `SidebarService` and the ports (interfaces) they need, in `application/ports.ts`.
- `infrastructure/`: adapters implementing the ports (git CLI, Git extension, `ps`/`lsof`/`/proc`, VS Code terminals, state, settings).
- `entrypoints/`: composition root `extension.ts`, tree provider, commands and pollers.

## Dependency rule

- `domain` imports only from `domain`; no `vscode`, no `node:*`.
- `application` imports only `domain` and `application`; no `vscode`, no `node:*`.
- `infrastructure` may import domain, application, `node:*`, `vscode` and itself, never `entrypoints`.
- `entrypoints` may import anything.

Check it with `npx vitest run test/architecture.test.ts`.

## Exemplar vertical slice

Follow `AddProject` when adding a feature: `src/domain/worktree.ts` -> `src/application/useCases/addProject.ts` -> `GitGateway` port (`src/application/ports.ts`) <- `src/infrastructure/git/gitCli.ts` -> `src/entrypoints/vscode/commands.ts`.

## Conventions

- No `any` in `src/`. Subprocesses only through `execFile` with an argument array, a timeout and a `maxBuffer`.
- Comments explain why, not what.
- `@types/vscode` is pinned to exactly `1.140.0`; `engines.vscode` is `^1.141.0`; no runtime `dependencies`.

## Environment

```bash
source ~/.nvm/nvm.sh && nvm use 24.22.0   # the default node on PATH is not supported
npm ci && npm run ci                       # lint, typecheck, build and test
npm run package                            # builds the .vsix
bash scripts/make-fixture.sh               # demo repo with two worktrees in .fixtures/ (launch config "Run Extension (demo fixture)")
npm run build:e2e                          # compiles the E2E launcher and suite into dist-e2e/
npm run test:e2e                           # builds, then runs the smoke test in a real VS Code (needs a display; CI uses xvfb-run)
```

There is no VS Code, Xvfb or sudo on the dev host, so the extension host cannot be run there; `test/bundle.test.ts` loads the built bundle against a stubbed `vscode` instead.

Honest limits: the E2E (`test/e2e/`) cannot run on the dev host and is only compiled there; its proof is the CI `e2e` job (Linux and macOS, VS Code 1.141.0 and stable) or `npm run test:e2e` on a machine with VS Code. The E2E reaches the extension through `TestApi`, exported only under `ExtensionMode.Test`. macOS `ps`/`lsof` parsing is proven from fixtures and the macOS CI job, not on this host.
