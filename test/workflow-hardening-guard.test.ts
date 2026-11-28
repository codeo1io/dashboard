import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import process from 'node:process'
import {describe, expect, it} from 'vitest'

/**
 * rm-1450 / rm-1437 restoration guard (2026-10-18, repository-maintenance
 * cycle:2 run 5723bb0a).
 *
 * The 2026.10.43 upstream absorb (64cd2f6a) carried upstream's copies of
 * fro-bot.yaml and codeql.yaml over this fork's hardened shapes: the
 * FRO_BOT_PAT secret-presence gate was deleted while the cron `0 0 * * *`
 * stayed armed with zero repo secrets provisioned, so every scheduled fire
 * failed at input validation ("Input required and not supplied: token").
 * The same absorb reverted pinned runner images to ubuntu-latest, dropped the
 * timeout ceilings (rm-603), downgraded the checkout pins to the v6.x digest,
 * and stripped CodeQL's conductor/ci-base-** PR trigger + SEMMLE override +
 * pre-init dependency setup.
 *
 * None of those regressions were red anywhere — workflows are executable
 * surfaces that tests never see — which is exactly why this guard exists:
 * every restoration in that batch is now pinned here so the NEXT absorb
 * (rm-252's standing window) fails a check instead of silently regressing.
 */

const workflowsDir = join(process.cwd(), '.github', 'workflows')

/** Full-line comments are trap-documenting prose here; assertions target executable text. */
function stripCommentLines(text: string): string {
  return text
    .split('\n')
    .filter(line => !line.trimStart().startsWith('#'))
    .join('\n')
}

function readWorkflow(name: string): string {
  const path = join(workflowsDir, name)
  if (!existsSync(path)) throw new Error(`missing workflow file: ${path}`)
  return stripCommentLines(readFileSync(path, 'utf8'))
}

/** Split a workflow into top-level `steps:` entries (name-anchored, comment-stripped). */
function splitSteps(workflow: string): string[] {
  const stepsIndex = workflow.indexOf('    steps:')
  if (stepsIndex === -1) return []
  return workflow
    .slice(stepsIndex)
    .split('\n      - name: ')
    .slice(1)
}

const CHECKOUT_V7_0_1 = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1'
const SCHEDULE_GATE_IF = "if: github.event_name != 'schedule' || env.HAS_FRO_BOT_PAT == 'true'"
// The Setup step rides BOTH gates in one condition: prehead-empty (the
// non-trusted-head route) AND the schedule gate. On the
// schedule-without-secret route Checkout is gated off, so an ungated Setup
// cannot even resolve ./.github/actions/setup — the PR #1185 fix gate this
// pin exists to keep from being absorbed away.
// eslint-disable-next-line no-template-curly-in-string -- the literal GitHub Actions expression text is the value under test
const SETUP_STEP_GATE_IF = "if: ${{ steps.prehead.outputs.ref == '' && (github.event_name != 'schedule' || env.HAS_FRO_BOT_PAT == 'true') }}"

// rm-1450/rm-1437 scope: this guard pins THIS branch's workflow hardening.
// Conductor's ephemeral GitHub-hosted validation snapshots (conductor/ci-*)
// replace .github/workflows with the default branch's copies by construction
// (the route's workflow-substitution mechanism — GitHub-hosted runners
// only), so until this restoration batch
// lands on main those synthetic PRs carry the pre-restoration shapes and
// pinning there reports the route's substitution, not a regression.
// GITHUB_HEAD_REF is a conductor/ci-* ref only on those synthetic PRs (unset
// on push, a real branch name on every durable PR), so the guard stays
// strict everywhere it must never regress.
const ciRef = process.env.GITHUB_HEAD_REF ?? process.env.GITHUB_REF_NAME ?? ''
const describeWorkflowGuard = describe.skipIf(ciRef.startsWith('conductor/ci-'))

describeWorkflowGuard('workflow hardening guard — fro-bot.yaml (rm-1450 restoration)', () => {
  const text = readWorkflow('fro-bot.yaml')

  it('keeps the cron armed but gated: job-env defines HAS_FRO_BOT_PAT from secret presence', () => {
    expect(text).toMatch(/cron: '0 0 \* \* \*'/)
    expect(text).toMatch(/HAS_FRO_BOT_PAT: \$\{\{ secrets\.FRO_BOT_PAT != '' \}\}/)
  })

  it('warns (does not fail) when the scheduled fire runs without the secret', () => {
    expect(text).toMatch(
      /- name: ⚠️ Fro Bot skipped \(FRO_BOT_PAT not configured\)/,
    )
    expect(text).toMatch(
      /if: github\.event_name == 'schedule' && env\.HAS_FRO_BOT_PAT != 'true'/,
    )
  })

  it('gates EVERY step that consumes secrets.FRO_BOT_PAT (no raw ungated consumer)', () => {
    const steps = splitSteps(text)
    expect(steps.length).toBeGreaterThanOrEqual(4)
    const consumers = steps.filter(step => step.includes('secrets.FRO_BOT_PAT'))
    // Checkout (token:), Run Fro Bot (github-token:), and — since upstream
    // #886/#887's trusted-PR-comment-head resolver (2026.11.29 adoption) — the
    // prehead step (GH_TOKEN for the permission/PR lookups).
    expect(consumers.length).toBeGreaterThanOrEqual(2)
    for (const step of consumers) {
      // The prehead resolver runs ONLY on trusted issue_comment events (its own
      // gate excludes every other trigger — scheduled runs included), so its
      // trust gate is the event scope, not the secret-presence gate.
      const gated =
        step.includes(SCHEDULE_GATE_IF) ||
        (step.includes('id: prehead') &&
          step.includes("github.event_name == 'issue_comment'"))
      expect(
        gated,
        `ungated FRO_BOT_PAT consumer step:\n${step.slice(0, 200)}`,
      ).toBe(true)
    }
  })

  it(`pins the Setup step's combined prehead + schedule gate (${SETUP_STEP_GATE_IF})`, () => {
    const setup = splitSteps(text).find(step => step.includes('uses: ./.github/actions/setup'))
    expect(setup).toBeTruthy()
    expect(setup).toContain(SETUP_STEP_GATE_IF)
  })

  it('runs the agent job on the pinned image with a bounded timeout (rm-188/rm-603)', () => {
    expect(text).toMatch(/runs-on: ubuntu-24\.04/)
    expect(text).not.toMatch(/runs-on: ubuntu-latest/)
    expect(text).toMatch(/timeout-minutes: 20/)
  })

  it(`pins checkout at the fork digest (${CHECKOUT_V7_0_1})`, () => {
    expect(text).toContain(`uses: ${CHECKOUT_V7_0_1}`)
    expect(text).not.toContain('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803')
  })
})

describeWorkflowGuard('workflow hardening guard — codeql.yaml (rm-1437 restoration)', () => {
  const text = readWorkflow('codeql.yaml')

  it('analyses conductor/ci-base-** validation PRs, not just main', () => {
    expect(text).toMatch(/branches: \[main, 'conductor\/ci-base-\*\*'\]/)
  })

  it('runs on the pinned image with a bounded timeout (rm-188/rm-603)', () => {
    expect(text).toMatch(/runs-on: ubuntu-24\.04/)
    expect(text).not.toMatch(/runs-on: ubuntu-latest/)
    expect(text).toMatch(/timeout-minutes: 20/)
  })

  it('points CodeQL at the repo-installed typescript (SEMMLE override + pre-init Setup)', () => {
    expect(text).toMatch(/SEMMLE_TYPESCRIPT_HOME: \$\{\{ github\.workspace \}\}\/node_modules\/typescript/)
    expect(text.match(/- name: 📦 Setup\n {8}uses: \.\/\.github\/actions\/setup/)).not.toBeNull()
  })

  it(`pins checkout at the fork digest (${CHECKOUT_V7_0_1})`, () => {
    expect(text).toContain(`uses: ${CHECKOUT_V7_0_1}`)
    expect(text).not.toContain('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803')
  })
})
