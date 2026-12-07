# AGENTS.md

Read-only Fro Bot monitoring dashboard. Two parts in one repo: a Node 24
native-TS Hono server (`src/`, strip-only, no backend build step) that serves the
API + GitHub OAuth, and a Vite + React 19 + Tailwind v4 PWA client (`web/`, built
via `bun run build:web` → `web/dist`, served at `/`). Authenticated single-operator
view of Fro Bot's cross-repo footprint.

## Critical security invariants

1. **Read-only by construction.** Every GitHub App installation token is minted
   with an explicit read-only `permissions` subset at mint time
   (`pull_requests/checks/issues/contents/metadata:read`, with
   `security_events`/`vulnerability_alerts:read` optional + graceful). The Agent
   App's registered permissions are therefore irrelevant to effective access.
   Never add a write code path.
   Upstream divergence disposition (verified 2026-09-29, run 262f170c research;
   re-verified at the 2026.10.48 adoption): `fro-bot/dashboard` upstream has
   adopted an isolated repository-editing (wiki) capability — visible in its
   package description and carried in `wiki-writer/` — while this fork keeps
   the read-only invariant absolute (standing never-absorb item, upstream PR
   #498). The upstream wiki-writer tree is EXCLUDED at every adoption (dropped
   from the merge; tsconfig/vitest do not reference it; the Dockerfile copies
   nothing from it). Any future absorb of upstream commits must exclude
   write-capability surfaces by default; the ledger tracks the absorb window
   at rm-252 and the disposition at rm-259.
2. **Redaction preservation.** `src/github/metadata.ts` reads
   `metadata/repos.yaml` from the `codeo1io/.github` `data` branch and exports
   `redactedNodeIds` (node_ids of `[REDACTED]`/`private:true` entries). The
   aggregator MUST exclude denylisted repos from the installation-enumerated set
   BEFORE any per-repo GraphQL query (a query is itself a leak signal), and MUST
   fail closed (serve stale/empty, never an unfiltered union) if the data-branch
   read fails. Never render/cache/log a private repo's real name.
3. **Never commit the App private key or cookie key.** `*.pem`/`*.key` are
   gitignored in-repo (not just machine-global).

## Conventions

- Rate limiting is per-path-class (public / operator / ingest), each 60 req/min by
  default; override via `RATE_LIMIT_MAX_{PUBLIC,OPERATOR,INGEST}` (invalid values fall
  back to the default per the house env convention). Set
  `RATE_LIMIT_TRUSTED_PROXY` to `1`/`true`/`yes` ONLY when the reverse proxy
  OVERWRITES `X-Forwarded-For` with the real client — keying then uses the first XFF
  hop (capped at 64 chars); behind an appending proxy, first-hop keying is
  client-spoofable.
- Bun (`bun install`, `bun run <script>`). Server (`src/`, `test/`, `scripts/`) is Node 24 native TS (strip-only): no
  enums, namespaces, parameter properties, or TS import aliases (`erasableSyntaxOnly`
  lint enforces this). The client (`web/`) is a full-TS Vite + React 19 workspace with
  its own `web/tsconfig.json` — excluded from the strip-only lint.
- `as unknown as X` for Octokit boundary casts; never `any`.
- `Result<T,E>` error-return shape for the app client (extraction seam).
- Gates: `bun run check-types` (server + `web/` + `.opencode`), `bun run lint`, `bun run test` (rebuilds the
  client via `pretest`, then runs Vitest). Always `bun run test`, never a bare `bun test`,
  which starts Bun's own runner. Build the client with `bun run build:web` →
  `web/dist`; `bun run dev` serves that prebuilt bundle. Direct `vitest run`
  invocations bypass `pretest` — suites that hit `/` will 404 on a stale or
  missing `web/dist`; build first (see
  `docs/solutions/workflow-issues/targeted-vitest-without-pretest-build-webdist-404s-2026-09-24.md`).
- `docs/runbooks/gateway-access.md` — how to reach the gateway behind `/operator/*` and read its
  logs. The operator surface is proxied to `fro-bot/agent`, so operator auth, session, and push
  evidence lives there and no test in this repo can reach it. Requires a local `marcusrbrown/infra`
  checkout. Since gateway v0.114.1, operator surfaces behind a reverse proxy additionally require
  `GATEWAY_OPERATOR_TRUSTED_PROXIES` on the gateway deployment (sign-in/rate limits are keyed on
  the resolved client address) — see the runbook's Trusted proxies section.
- `docs/solutions/` — documented solutions to past problems, organized by category
  with YAML frontmatter (`module`, `tags`, `problem_type`). Relevant when
  implementing or debugging in documented areas.
- Validate workflows with actionlint via the container form (see
  `docs/solutions/workflow-issues/actionlint-pipx-missing-container-form-2026-09-19.md`)
  — the container form assumes nothing from the host (no pipx/python
  dependency on the runner image).
- New `.yaml`/`.yml` files must single-quote string values — eslint's `yml` plugin
  enforces `yml/quotes` repo-wide (`pnpm lint`), e.g. `patterns: ['*']` in dependabot groups.
- `.agents/skills/` is the canonical home for cross-harness agent skills (read by
  both OpenCode and GitHub Copilot). Install shared skills there, not per-harness:
  e.g. `npx impeccable skills install --providers=agents --scope=project`. The CI
  Design Check pins `impeccable@4.6.0` in `.github/workflows/main.yaml` (exact pin
  for reproducibility); 4.x honors `.impeccable/config.json` `ignoreValues` (verified
  against the `--ease-spring` bounce-easing token), but the detector cannot read Tailwind
  utilities — static pages like `web/privacy.html` must declare role sizes explicitly
  (see its `<style>` block) or `flat-type-hierarchy` fires; bump the pin in both places
  together.
- Live/browser verification needs the dev server backgrounded and run without
  `--watch` (which masks crashes by parking). The recipe — and the orchestrator-owns-
  the-server pattern for subagent verification — is in
  `docs/solutions/workflow-issues/dev-server-hang-background-no-watch-kill-orphans-2026-06-25.md`.
- A `Fro Bot` check that dies in ~34s on `Timeout waiting for server to start after
  5000ms` used to mean a poisoned session cache, recoverable only by deleting every
  `opencode-*` Actions cache. That is fixed upstream as of `fro-bot/agent` v0.107.1,
  which repairs the restored database before bootstrap, so a poisoned cache now heals
  on the next run. The pin is well past that, so **do not purge caches** — on a current
  pin this signature is a new problem, not the old one. Background in
  `docs/solutions/workflow-issues/opencode-bootstrap-timeout-cache-purge-2026-08-31.md`.
- Fro Bot's `output-mode` defaults to `auto`, which resolves to `working-dir` for
  schedule/dispatch runs — the agent edits the tree and expects a caller-side commit/PR
  step. Without one, fixes vanish at runner teardown while reports claim success. The
  workflow now sets `branch-pr` for those triggers; verify delivery by confirming a
  fro-bot-authored PR exists, not by reading run status. See
  `docs/solutions/workflow-issues/workflow-output-mode-auto-discarded-agent-fixes-2026-08-31.md`.
- The `Fro Bot` workflow on this fork is ACTIVE but schedule-gated (re-verified
  2026-10-15 and restored 2026-10-18, run 5723bb0a): the cron `0 0 * * *` stays
  armed while codeo1io/dashboard has no `FRO_BOT_PAT` secret, so the
  `HAS_FRO_BOT_PAT` job-env gate skips every scheduled fire with a warning
  instead of failing it (manual dispatch still runs). The 2026.10.43 upstream
  absorb deleted that gate and every scheduled run failed until it was restored
  — `test/workflow-hardening-guard.test.ts` now pins it. Check `gh workflow list`
  state and secret presence before changing the gate or the cron.

## Cloned Dependency Source

Read-only dependency source repositories are available under
`.slim/clonedeps/repos/` for inspection. Do not edit these clones.

- `.slim/clonedeps/repos/fro-bot__agent/` — `fro-bot/agent` at the CI-pinned
  tag — the `fro-bot/agent@<sha> # vX.Y.Z` comment in
  `.github/workflows/fro-bot.yaml` is the source of truth; do NOT hardcode the
  version here (it silently drifted v0.122.1 → v0.122.3, so the entry is kept
  version-agnostic by construction). Mirror re-provisioned 2026-10-15 —
  provision with `git clone --depth 1 --branch <pin>` if absent; the
  gateway's operator OAuth return path contract, GitHub App client, secret
  readers, Hono build/serve split, and runtime logger/Result primitives that
  this app mirrors.

## Landing-pipeline traps

- A landing merge can itself re-track `.conductor/` engine state on main (landing
  commits may carry breadcrumbs) — after EVERY merge, `git ls-files .conductor`
  must end empty; staged untracks do NOT ride candidate-delta merges (the
  validation clone's `:(exclude).conductor/**` pathspec drops them), so the cure
  is a main-direct `git rm -r --cached .conductor` whose deletions ride the
  landing merge itself. `.conductor/` is also gitignored in-repo (rm-175,
  belt-and-braces) so fresh breadcrumbs cannot be `git add`-ed — but the
  post-merge emptiness check stands, because a candidate lineage's landing
  commit can still carry already-tracked breadcrumbs. Root mechanism + cure:
  `docs/solutions/workflow-issues/validation-clone-exclude-pathspec-drops-staged-breadcrumb-deletion-2026-09-24.md`.
- Branch protection on `main` is a shell today: the protection object exists
  but carries no required checks and does not enforce for admins (re-probed
  2026-09-25; rm-116 tracks filling it with the Main job conclusions + CodeQL,
  strict, admin-enforced). Nothing structurally blocks red-check merges until
  rm-116 lands — verify the live object before relying on any protection
  claim. Once checks are in force, if a hotfix must land while a required
  check cannot run, the override path is: temporarily
  `enforce_admins.enabled=false` via `gh api -X PUT
  /repos/codeo1io/dashboard/branches/main/protection` with the full protection
  body preserved, land, then re-enable enforcement in the same session — never
  delete the protection object (recreating it drops the check list; a
  body-less recreate produces exactly the current all-empty shell state).
- Landing merges can silently drop a batch's deliverables: the 2026-10-09
  landing (3e3664c) resolved modify-vs-delete as DELETE for its own batch's
  `test/roadmap-integrity-guard.test.ts` while the batch doc still claimed it
  (the ledger then sat unguarded at 237 defs). Since 2026-10-16, batch docs
  declare deliverables in a `## Deliverables` section (backticked repo-relative
  paths) and `test/roadmap-integrity-guard.test.ts` fails the suite if any
  declared file is absent or the newest carrier's census claim diverges from
  the live ledger — write batch docs with the marker, and after EVERY landing
  merge run the guard plus `node scripts/roadmap-census.ts` on main.



## Agent rules

The Fro Bot agent (`.github/workflows/fro-bot.yaml`) works under these rules, in addition to the
invariants above. `test/fro-bot-workflow.test.ts` pins each one.

- Every ask, including program briefs dispatched from the upstream programming farm, is held against this file. This fork's metadata source is `codeo1io/.github`.
  The agent may accept, decline or counter, answers before it changes anything, and never overrides
  these rules to fit an ask.
- Dispatched prompts and the daily pass deliver through a branch and a pull request
  (`output-mode: branch-pr`), never a direct push to `main`.
- Pull requests get a review-only pass, and that includes pull requests opened by the `fro-bot` user,
  which GitHub cannot request a review for. Fork and `[bot]`-authored pull requests are skipped.
- The model is picked by kind of work: `FRO_BOT_MODEL_REVIEW` for pull request reviews and
  `FRO_BOT_MODEL_ACT` for everything else. Each tier falls back to `FRO_BOT_MODEL` on its own, and an
  unset tier never borrows the other tier's model.
- The agent step sets `repo-skills`, so it loads `.agents/skills/` from the default branch, and only
  on the triggers the action trusts.
- Checkouts set `persist-credentials: false`, the agent step runs with `isolate-agent`, and
  `fro-bot/agent` is pinned by commit SHA with its version in a comment.

