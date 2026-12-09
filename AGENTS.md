# paseo-companion

A Paseo plugin: Usage, Pull requests, and System screens. [README.md](README.md) says what each one shows.

## Layout

| Path                | Runs in                        | Owns                                                                                                                                                        |
| ------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.server.ts`   | the plugin process, under Node | Registers RPCs, feeds, and hooks.                                                                                                                           |
| `server/<feature>/` | the plugin process             | Reads (omp, `gh`, Paseo, `/proc`), caches them, and builds each view.                                                                                       |
| `index.client.tsx`  | the Paseo app (React Native)   | Registers screens, sidebar rows, badges, pills, and actions.                                                                                                |
| `client/`           | the Paseo app                  | Stores that subscribe to feeds, and components that render views.                                                                                           |
| `shared/`           | both                           | The RPC and feed contracts as zod schemas, the view types, pure formatting, and the mark's geometry (`mark.ts`).                                            |
| `fixtures/`         | tests                          | `*.input.json` are captured reads; `*.view.json` are the views the tests build from them.                                                                   |
| `scripts/`          | Node, by hand                  | `project-icons.ts` (`npm run icons`), `brand.ts` (`npm run brand`), `screenshots.ts` (`npm run screenshots`), and the daemon client they share with `e2e/`. |
| `brand/`            | the README                     | `hero.svg`, which `scripts/brand.ts` draws, and the wordmark's font.                                                                                        |
| `screenshots/`      | the README                     | Pictures of each screen, which `scripts/screenshots.ts` draws from the fixtures.                                                                            |
| `e2e/`              | Node, against the live daemon  | Reloads the plugin and calls each RPC and feed through the daemon.                                                                                          |

The server decides and words everything; the client renders the view it receives. When a screen needs a new fact, add it to the view in `server/<feature>/view.ts` and its type in `shared/`, not a computation in `client/`.

TypeScript project references enforce the boundaries: `tsconfig.client.json` covers `client/` and `shared/` without Node types, and `tsconfig.server.json` covers the rest. A client import of `server/` fails `tsc -b`.

The plugin SDK's contract is its type declarations, under `node_modules/@getpaseo/plugin/dist/`.

Paseo gives the client its own `react` and `react-native` at run time, so their versions in `package.json` only type-check and test the code. Keep them equal to the versions in Paseo's app (`packages/app/package.json` in `getpaseo/paseo`); a newer React lets the code use APIs the app does not have.

## Checks

- Set up a clone: `mise install && npm install` (installs the pinned Node, then dependencies and both `pre-commit` and `pre-push` hooks via `prek`).
- Run one check by hand: `npx prek run <id> --files <paths>` (or `npm run <script>`: `format`, `lint`, `typecheck`, `knip`, `dupes`, `test`, `lint:md`).
- Run all checks across both stages: `npm run check`.

Hooks live in `.pre-commit-config.yaml` and run in CI (`.github/workflows/ci.yml`):

- **pre-commit**: fixers first (`oxfmt`, `taplo`, trailing whitespace, final newline, line endings), then in parallel: built-in syntax and hygiene checks, `betterleaks` (staged), `typos`, `actionlint` and `zizmor` on the CI workflow, `private-text`, lockfile agreement, `oxlint` (type-aware), `tsc -b`, `vitest`, and `rumdl`.
- **pre-push**: `betterleaks` (full history), `knip`, and `jscpd`.

A view test compares its view with `fixtures/<feature>.view.json`. When a change is meant to alter a view, run `npx vitest run -u` and read the fixture diff: every changed value must be one the change intended.

This repository is public. A fixture captured from a live host carries its owner's names, hostnames, addresses, and paths; replace them with neutral ones (`acme`, `example.org`, `/home/me`, `192.0.2.0/24`) before committing. The `private-text` hook (`scripts/check-private.ts`) enforces built-in shapes (MAC addresses, RFC 1918 IPv4, personal `/home/<user>` or `/Users/<user>` paths) plus owner regexes from `~/.config/private-patterns` and `<git-common-dir>/private-patterns`, both shared across all worktrees.

`npm run e2e` checks the plugin end to end. It is not part of the hook, because it reloads the plugin in the running daemon and needs `gh` and `omp` signed in.

`npm run screenshots` draws `screenshots/` again; run it when a change alters what a screen shows, and look at every picture. It opens Paseo's web build against the running daemon and answers the plugin's requests from the fixtures, so the pictures show only made-up names. It needs Playwright's browser once: `npx playwright-core install chromium-headless-shell`.

## Rules

- Fix the cause of a finding. Do not loosen a config, cast to silence the compiler, or add `!` after a lookup. A suppression names one rule on the narrowest line and gives the reason: `// oxlint-disable-next-line <rule> -- <reason>`. A rule that is wrong for the whole codebase is changed in `.oxlintrc.json`, with the reason in a comment there.
- The Paseo daemon is shared with live agent sessions. Load new code with `paseo plugin reload paseo-companion`. Never restart or stop the daemon.
- The plugin has no logger API. Paseo records the plugin's stderr in the daemon log, so the server reports failures with `console.error`.
