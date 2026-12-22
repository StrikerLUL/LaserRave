# LaserRave – notes for contributors and coding agents

## Pull requests
- Open **one PR at a time, against `main`**. Start the next one only after the previous PR is merged. Never base a PR on another PR's branch (a merge deletes that branch and GitHub closes the stacked PR).
- If a PR gets a conflict after another merge: merge `origin/main` into the PR branch (no rebase / force-push), run `npm test` and `npx vite build`, push.

## Where new code goes
- **New features go into their own file in `src/features/`** (`export function init(host)`; optional hooks are listed in `src/FeatureRegistry.js`). `main.js` loads that folder automatically. Do not append feature code to the end of `src/main.js`; that is what made parallel PRs collide.
- If a feature needs something from `main.js`, add it to `appHost` (last block of `main.js`) instead.
- The app core is split into `src/app/` (one module per area: scene, lasers, playback, render loop, editors …). `main.js` is only the entry point: imports, start-up order (`setupX()` calls) and `appHost`. Top-level variables that more than one module assigns live in `src/app/state.js` as `appState.<name>`. Keep every file under 1000 lines (`tests/fileSize.test.js`); add a new module instead of growing one.
- **Stages** live in `src/stages/` (a builder per stage: solid parts + mount lines for the lights) with name/light levels in `src/StageLayouts.js`. Lights hang on trusses through `StageRig.js`; never place them by fixed numbers elsewhere. `tests/stagePlans.test.js` fails when anything overlaps.
- Put testable logic in a plain module (`src/Something.js`) and keep the feature file for UI glue.

## Checks
- `npm test` (node --test), `npx vite build`, browser smoke test: `npm run build && npx vite preview` then `npm run test:e2e`.
- UI text is German.
