# Build and bundling

Checked against Forge CLI 15.1.0 (`@forge/bundler` 7.3.2), locally only.

- Forge bundles function code with webpack. `.js` goes through babel-loader and `.ts` through ts-loader, which uses the TypeScript the CLI ships (5.9.2, not the project's TypeScript 7). ts-loader reads the app-root `tsconfig.json`. Without one it falls back to an empty default (ES5 target), and the core does not compile.
- ts-loader cannot handle `.ts` import specifiers. `allowImportingTsExtensions` with `noEmit` fails with "TypeScript emitted no output", and `rewriteRelativeImportExtensions` makes webpack look for `./x.js`, which does not exist. Core and adapter imports are therefore extensionless.
- `npm run eval` runs the TypeScript directly with Node 24 type stripping. `scripts/ts-resolve.mjs` adds `.ts` to extensionless relative imports for that run.
- `forge lint` type-aware ESLint needs `src/index.js` inside the root tsconfig, so the tsconfig sets `allowJs` and includes `src/**/*.js`.
- The entry stays `src/index.js`. It re-exports the TypeScript handlers from `src/forge/handlers.ts`, and the manifest `function` handlers point at `index.<name>`.

## Local bundle check (no upload)

`npm run bundle-check -- <handler names...>` builds `src/index` with the CLI's own webpack config (`getCommonWebpackConfig`, node target, as in `NodeBundler`), fails on any webpack or TypeScript error, loads the bundle, and checks that the named handlers are exported. It skips the runtime wrapper download, `forge build`, and every network call.
