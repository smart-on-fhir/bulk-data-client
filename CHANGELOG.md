# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [1.4.0] - 2026-12-16

### Added
- New `statusRetry` option (`limit`, `statusCodes`, `maxDelay`). Status requests that fail with `401`, `408`, `429`, `500`, `502`, `503` or `504`, or with a network error, are now retried instead of ending the export, which could happen hours into a long export. The client waits as long as the `Retry-After` header says, or 1s, 2s, 4s... (at most `maxDelay`, 5 minutes by default), and gives up after `limit` (300 by default, about a day) consecutive failures. After a `401` it gets a new access token first. Each retry is printed and logged as a `status_error` entry with extra `attempt`, `limit` and `delay` properties (not as a new event, which log readers like bulk-fhir-log-summary would not understand). The `status_error` that ends the export has them too, with the number of retries made as `attempt` and `null` as `delay`. Before, got retried `429` and `5xx` status responses (but not `401`) twice within a few seconds, and network errors twice; that is now part of `statusRetry`
- The `kickoff` log entry has a new `statusEndpoint` property (`null` if the kick-off failed)

### Changed
- An export resumed with `--status` is now logged with the `exportId` of the run that started it, found by its `kickoff` entry in the log (also in rotated log files, and by the `content-location` response header for logs from older versions). Before, each run got a new `exportId`, and since resumed runs log no `kickoff`, log readers like bulk-fhir-log-summary could not tell which export they belonged to. If the `kickoff` is not found, the run is logged under a new `exportId` as before, and the CLI says so

### Fixed
- Answering "yes" to "Do you want to signal the server that this export can be removed?" failed with ``Missing `url` property`` for exports resumed with `--status`, because the status endpoint was only recorded during kick-off. `client.statusEndpoint` is now also set when resuming. If asking the server to remove the export fails for another reason, the CLI now prints a warning instead of ending the (already completed) export with an error
- A `Retry-After` header with an HTTP date (instead of seconds) made the client check the status again after about 1ms instead of waiting until that date
- `SIGHUP` and `SIGTERM` ended the CLI silently, with nothing in the console or the log. This hit long exports started in the background (Node undoes `nohup`) when the SSH session dropped or the OS ended the login session on logout. The CLI now prints and logs a `client_error` naming the signal and the `--status` URL to resume the export with, flushes the log, and exits with code `129` (`SIGHUP`) or `143` (`SIGTERM`)
- Canceling an export with Ctrl+C (`SIGINT`) logged nothing and exited with code `0`. It is now handled like `SIGHUP`/`SIGTERM`: a `client_error` with the `--status` URL to resume with, and exit code `130`. Pressing Ctrl+C a second time exits at once, without waiting for the log to be flushed

## [1.3.2] - 2026-10-23

### Fixed
- Failed exports exited with code `0` when there was no terminal (e.g. in CI or cron) and `SHOW_ERRORS` was not set, because the "Would you like to see error details" prompt threw. They now exit with code `1`
- A manifest entry without a `url` crashed the client outside of `run()` (as an unhandled rejection), so `run()` did not reject. Manifest entries in `output`, `deleted` and `error` must now have a `url`, and invalid ones are reported like other invalid manifests (`status_error`, then `client_error`)
- `run()` now also rejects if queuing the downloads for a manifest page fails, instead of the error becoming an unhandled rejection
- The CLI crashed while logging `status_page_complete` for manifests without an `error` array
- `node . --version` printed a hard-coded `2.0.0` instead of the version from `package.json`
- The reporters printed nonsense durations ("Download completed in 2964 weeks…" or `NaN`) when no file download had started, e.g. for an empty manifest. They now print "Download completed. No files were downloaded"

## [1.3.1] - 2026-10-23

### Security
- Require a Node.js version that includes the [October 2026 security releases](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases): `^22.23.4 || ^24.22.1 || >=26.12.1`. Node 18 and 20 are end-of-life and no longer supported. With `engine-strict=true` in `.npmrc`, `npm i` / `npm ci` now fails with `EBADENGINE` on older Node versions
- Stop requesting Brotli (`br`) compressed responses, both for file downloads and for all other requests (kick-off, status, auth, etc.), and refuse to decode Brotli encoded file downloads. Defense in depth against CVE-2026-111497 (Brotli decoder out-of-bounds write) for library users still on unpatched Node versions
- PDF attachments are now parsed with `isEvalSupported: false`, which mitigates CVE-2024-4367 / GHSA-wgrm-67xf-hhpq (arbitrary JavaScript execution from a malicious PDF) in the `pdfjs-dist` 2.x version we use
- `npm audit fix` (non-breaking): runtime `moment` `2.30.1` → `2.31.0` and `http-cache-semantics` `4.2.0` → `4.3.0` (via `got`), plus several dev dependencies

### Changed
- `.nvmrc` now points to Node `24.22.1` (was `18`)
- Upgraded `@types/node` `18` → `24`
- `content-encoding` response headers are now matched case-insensitively
- Upgraded the test toolchain: `mocha` `9` → `11`, `ts-mocha` `10` → `11`, `nyc` `15` → `18`, `@types/mocha` `9` → `10`, and added `ts-node` `10` as an explicit dev dependency (it was previously only pulled in by `ts-mocha` 10, as `ts-node` 7)
- TypeScript `target` raised from `ES2021` to `ES2023`. `useDefineForClassFields` is explicitly set to `false` to keep the existing class field semantics, so the emitted code in `built/` is unchanged
- Added a GitHub Actions workflow that builds, checks that `built/` is up to date, and runs the tests on Node `22.23.4` and `24.22.1`

### Fixed
- The CLI could exit silently with code 0, without doing anything, on Node 20+ (#26). The `.well-known/smart-configuration` and `CapabilityStatement` requests used got 11's `cache` option, and on Node 20+ such requests can never settle (e.g. for small or 404 responses that the server does not mark `no-store`). These requests are no longer cached. The `noCache` parameter of `getWellKnownSmartConfig()` and `getCapabilityStatement()` is now ignored
- On errors the CLI called `process.exit()` without waiting for the log file to be written, so the `client_error` entry, and sometimes earlier entries, could be missing from the log. It now flushes the log first, and no longer opens a second logger on the same file
- Removed `this.timeout()` calls from inside arrow-function tests in `test/logging.test.ts`. They targeted the parent suite, and since mocha 11 that re-arms the timeouts of tests that have already finished, failing them with "done() called multiple times"
- Spawned CLI processes in tests now run `ts-node` in transpile-only mode (type checking is covered by `npm run build`), keeping the test run fast without ts-node 7's compile cache
- `test/auth.test.ts` no longer needs a local, gitignored `config/test.js`. It generates its own EC signing key, so the tests also pass in a fresh clone (and in CI)

## [1.3.0] - 2026-08-26

### Added
- Test coverage for the JWT authorization flow (EC and RSA key signing, access token caching and renewal) - previously untested
- Test coverage for the S3 destination path - previously untested
- New `awsEndpoint` config option, for pointing the S3 client at custom S3-compatible endpoints (e.g. MinIO) instead of real AWS S3

### Changed
- Upgraded TypeScript `4.4.2` → `5.9.3` and typedoc `0.22.3` → `0.28.20`
- Migrated from `aws-sdk` (v2) to `@aws-sdk/client-s3` + `@aws-sdk/lib-storage` (v3)
- Upgraded `jsonwebtoken` `8` → `9` (and `@types/jsonwebtoken`)
- Upgraded `winston`, `moment`, `node-jose`, `express`, `cors`, `commander`, `ts-mocha`, `@hapi/code`, `@types/pdfjs-dist` and related `@types/*` packages within their existing major versions
- Relaxed `engines.node` from `>=15 <19` to `>=15`

### Fixed
- S3 destination: fixed a bug where the whole `s3://bucket-name/optional-subfolder` path was sent as the S3 bucket name instead of being split into a bucket name and a key prefix
- S3 destination: fixed a fire-and-forget upload race where a failed S3 upload could be silently swallowed (only logged to the console) instead of failing the export
- Test harness: spawned CLI test processes no longer inherit the test runner's own `TS_NODE_PROJECT`, which could cause them to compile against the wrong `tsconfig.json`
- Removed an implicit dependency on the global `fhir4` type namespace in `src/lib/utils.ts` (now explicitly imported)
- Fixed a wrong `readme` path and an invalid `gitRemote` value in `typedoc.js` that broke doc generation and source links
- Removed the dead `zlib` npm dependency (Node's built-in `zlib` module always wins resolution over it, so the dependency was never actually used)
- Fixed the `logStatusProgress` test to match its default-off behavior

### Docs
- Documented the new `awsEndpoint` option
- Documented that Epic's bulk-data endpoint requires `lenient: false` (it does a strict check on the `Prefer` header and rejects the standard `respond-async, handling=lenient` value)
