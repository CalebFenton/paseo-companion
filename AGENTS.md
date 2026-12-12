# paseo-companion

## Commands

- While editing, the narrowest checks are `npx vitest run <test-file>`, `npm run typecheck`, and `npm run lint`.
- The commit and push hooks are the full gate, and CI runs the same hooks, so a commit and a push run it for you. `npm run check` runs it without a commit; `npx prek run <id> --files <paths>` runs one hook from `.pre-commit-config.yaml`.
- When a change is meant to alter a view, run `npx vitest run -u` and read the diff of `fixtures/<feature>.view.json`: every changed value must be one the change intended.
- When a change alters what a screen or a sidebar row shows, reload the plugin, run `npm run screenshots`, and look at every picture in `screenshots/`. The pictures show Paseo's desktop web build only, not a phone's layout. It needs Playwright's browser once: `npx playwright-core install chromium-headless-shell`.
- `npm run e2e` is the only check of the live reads (omp, `gh`, Paseo). No hook runs it, because it reloads the plugin in the running daemon and needs `gh` and `omp` signed in.

## Rules

- The server decides and words everything; the client renders the view it receives. When a screen needs a new fact, an order, or a wording, add it to the view in `server/<feature>/view.ts` and its type in `shared/`, not a computation in `client/`: no test renders the client, so only what the server builds is checked.
- The client also runs in Paseo's native phone app, which cannot be run from this machine, and a check in a browser does not cover it. After a client change, report the phone as not checked. Where `@getpaseo/plugin/client/ui` has a component, such as `ScrollView`, use it in place of React Native's.
- Before using a Paseo plugin API, read its type declarations under `node_modules/@getpaseo/plugin/dist/`. They are the contract for the installed version.
- Paseo gives the client its own `react` and `react-native` at run time, so their versions in `package.json` only type-check and test the code. Keep them equal to the versions in Paseo's app (`packages/app/package.json` in `getpaseo/paseo`); a newer React lets the code use APIs the app does not have.
- This repository is public. In a fixture or a document, replace the owner's names, hostnames, addresses, and paths with neutral ones (`acme`, `example.org`, `/home/me`, `192.0.2.0/24`). The `private-text` hook finds only fixed shapes and the owner's listed patterns, not every private name.
- Do not silence a type or lint finding by loosening a config or adding a cast. A suppression names one rule on one line and gives the reason: `// oxlint-disable-next-line <rule> -- <reason>`. A rule that is wrong for the whole codebase is changed in `.oxlintrc.json`, with the reason in a comment there.

## STOP

- Do not restart or stop the Paseo daemon: live agent sessions share it. Load new code with `paseo plugin reload paseo-companion`. A reload reaches this host's daemon only; another host that runs the plugin loads its own clone.
- Do not raise `requirements.paseo` in `paseo-plugin.json` until the owner confirms the Paseo version on each of their devices: an app older than the minimum refuses the whole plugin.
