# CLAUDE.md

## The project

`oleoduc` (French for "pipeline") is a small published npm library (`oleoduc` on npm, Apache-2.0 license) that makes working with Node.js streams easier. It provides building blocks to transform, filter, group, write, concatenate and merge data streams. It also handles errors across the whole chain and lets you await a pipeline like a promise (`await oleoduc(...)`) or iterate over it with `for await`.

Typical use cases: reading a file line by line and inserting each document into a database without loading everything into memory, streaming a MongoDB cursor as JSON or CSV into an HTTP response, processing chunks in parallel (`parallel: n`).

`README.md` is the reference user documentation: each public function has its own section there (parameters and examples).

## Architecture

- `src/index.ts`: the single entry point; it exports the whole public API and its types. It also keeps the legacy alias `compose = pipeStreams` (inherited from 0.8.x), which must be kept.
- `src/<function>.ts`: one file per public function, named after it (`transformData.ts`, `writeData.ts`…).
- The two composition functions:
  - `oleoduc(...streams, [options])` pipes the streams and returns a `Promise<void>` that rejects on the first error from any stream.
  - `pipeStreams(...streams, [options])` pipes the streams and returns a single stream that forwards errors. This stream is iterable if the last one is readable.
- `src/utils/` holds the internal machinery, not exported:
  - `parseArgs`: the last argument is taken as options if it is a plain object without a `pipe` method. It sets `objectMode: true` by default.
  - `pipeChain`: pipes the streams with `stream.pipeline` (it destroys them all when one fails) and tells whether the stream the caller listens to got the error. `prepareStages` gives `pipeline` what it would not treat right: `shieldLast` for `process.stdout`, `process.stderr` and an http response given last, `adaptLegacy` for the streams of the old API.
  - `pipeReadableFirst`: a chain that does not start with a writable stream; its last stream stands for the chain.
  - `wrapStreams`, `Duplexer` and `WritableChain`: a chain that starts with a writable stream; the wrapper writes to the first stream, reads the last one (`Duplexer`) and finishes once `pipeline` has, and destroys the first stream when it is destroyed (`pipeline` destroys the others).
- Parallelism in `transformData` and `filterData` relies on `parallel-transform`, the only runtime dependency (with its types); `writeData` counts its running writes itself.

## Commands

```sh
npm test            # mocha on test/ via tsx (tests import src/*.ts directly)
npm run lint        # eslint on src/ and test/ (with prettier)
npm run build       # .tools/build.sh: dist/esm, dist/cjs, then type-checks src/ and test/ (tsconfig.test.json)
npm run coverage    # nyc, report in .coverage/
npm run hooks       # installs a pre-commit hook that runs test, lint and build
npm run mutation    # Stryker mutation testing (Node >= 22), report in .mutation/index.html
bash .tools/check-package.sh  # after build: checks the tarball npm would publish (publint, attw, ESM and CJS import)
```

`check-package.sh` runs in CI and in `release.sh` before the tag: a release cannot publish a tarball whose exports, types or files are broken. Published files are listed in the `files` field of `package.json`.

To run a single test file: `npx mocha test/transformData-test.ts`.

Mutation testing changes the source one small edit at a time and checks that a test fails each time: a surviving mutant is either a missing test or an edit with no visible effect. The whole of `src/` takes about 5 minutes; to check only the files of a change: `npm run mutation -- --mutate src/writeData.ts,src/groupData.ts`.

Every surviving mutant is either killed by a new test or marked with a `// Stryker disable next-line <Mutator>: <reason>` comment saying why the change has no visible effect (an option replaced by another, a Node version Stryker does not run…). A change to `src/` must not leave an unexplained survivor.

`npm run release` (`.tools/release.sh`) publishes to npm, pushes a git tag and a version bump commit to `master`. Never run it without an explicit request.

## Constraints and conventions

- **Node >= 20 compatibility.** CI runs the tests, the build and `check-package.sh` on Node 20, 22, 24 and 26. The CJS build targets `es2022`. Do not use any Node API missing from Node 20: `tsc` does not downlevel runtime APIs.
- **Dual ESM and CJS publishing.** The `exports` field of `package.json` points to `dist/esm` and `dist/cjs`, with their `.d.ts` files.
- **Relative imports with the `.ts` extension** (`import {x} from "./x.ts"`). `rewriteRelativeImportExtensions` rewrites them at build time.
- TypeScript `strict`, and `any` is forbidden (`@typescript-eslint/no-explicit-any: error`).
- Prettier: 4 spaces, 120 columns, `bracketSpacing: false` (`{x}`, not `{ x }`).
- Tests:
  - one `test/<function>-test.ts` file per function;
  - mocha `describe`/`it`, with `assert` (`deepStrictEqual`, `strictEqual`);
  - helpers in `test/testUtils.ts` (`createStream`, `streamArray`, `delay`, `createSlowStream`, `assertErrorMessage`);
  - `it.only` is forbidden by the linter.
- **Adding a public function**: create `src/<function>.ts`, export it with its types from `src/index.ts`, add `test/<function>-test.ts`, add its name to `EXPECTED_EXPORTS` in `.tools/package-smoke/check.cjs`, then document the function in `README.md` (API section table of contents and a dedicated section).
- **Keep `README.md` in sync with every change to `src/`.** A change that alters what a user sees of a public function (signature, options and their defaults, returned value, emitted events, errors, output of an example) updates its section of `README.md` in the same branch: parameters, defaults and examples with their output. Run an example whose output you change rather than guessing it. A breaking change also gets its row in `MIGRATION.md`.
- `dist/` and `.coverage/` are generated and ignored by git: do not edit them.
