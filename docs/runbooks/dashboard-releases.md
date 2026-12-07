# Dashboard releases

> **FORK DEVIATION (codeo1io/dashboard, item 461b, 2026-11-20).** This runbook
> describes the upstream fro-bot/dashboard release machinery, which is
> upstream-owner-owned and INERT on this fork: `release-pending.yaml` gates on
> the fro-bot release App (`APPLICATION_ID`/`APPLICATION_PRIVATE_KEY`), which
> is not configured here — the route collapses to no-op and the job never
> runs. The sections below are kept verbatim for upstream parity; what
> actually releases on this fork is described under **Fork release model** at
> the end. The fork's `release.yaml` carries a UNION trigger: the batch-notes
> branch (below) stays inert until an App-authored `release/pending` squash
> actually exists here; the legacy classifier branch does all fork releasing.

Releasable changes on `main` collect in one `release/pending` pull request. The App opens it and keeps it current on every push to `main`. The title shows the next release version, and the body lists the changes ready to ship. An ordinary merge to `main` does not publish an image.

## Release

Squash and merge the `release/pending` pull request whenever you want to ship. There is no hold, schedule, approval step or waiting period. Merging is the decision to release.

The Release workflow publishes the squash commit from that pull request. Its guard only checks that the commit is a notes-only squash of the App's `release/pending` pull request; it does not check who merged it. Release then builds, smoke-tests and scans the image, publishes it and requests deployment of the published version and digest. Production still requires approval in infra.

To refresh the pull request by hand, run `gh workflow run release-pending.yaml --ref main`.

## Recover a failed release

If Release fails, fix the cause on `main`. The next push refreshes `release/pending` right away. Its notes start from the last published release, so they still include the changes from the failed batch. Merge it to release. Nothing waits on the failed run.

If the failure was transient and nothing needs to change, re-run the failed Release run instead. Release cleans up its tag and GitHub Release when it fails, so a re-run starts clean.

If the image is published but the deployment request fails, request deployment in infra. Use the version and digest from the GitHub Release. Do not republish the image.

## Fork release model (codeo1io)

The fork keeps the pre-2026.11.28 merge-driven release path as its primary
publisher:

- `release.yaml` triggers on the hard-release corpus (src/web/public,
  Dockerfile, bunfig.toml, tsconfig*, release tooling, gzip sidecars) plus
  `docs/releases/batch.md`, plus `workflow_dispatch` (operator no-op
  override on main).
- The guard classifies the pushed range with `scripts/should-release.ts`
  (upstream's 2026.11.28 classifier vintage + the fork's rm-602
  gzip-sidecar hard path); a qualifying merge publishes the image and tag
  exactly as before the adoption.
- The verified batch-squash branch is present and armed: if an
  App-authored `release/pending` squash ever lands here, it publishes
  through upstream's verification (App-authored, merged, exact squash SHA;
  the merger is not checked, upstream 2026.12.0 #987).
- Tests pinning the union: `test/release-workflow.test.ts` (trigger shape),
  `test/should-release.test.ts` (publisher-trigger union + classifier),
  `test/release-trigger-paths.test.ts` (rm-154/rm-248 parity), and the
  corpus allowlist in `scripts/release-paths.ts`
  (`WORKFLOW_TRIGGER_ONLY_PATHS` carries `docs/releases/batch.md`).
