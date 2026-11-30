# Pi 1.7.0, Anthropic and OpenAI routes only, five-reviewer roster

## Objective

Raise the managed Pi pin to 1.7.0, remove the Cloudflare-hosted open models so
every managed route uses Anthropic (`claude-bridge`) or OpenAI
(`openai-codex`), and move the review roster from four reviewers to five: Sol
takes architecture and a new Terra reviewer owns simplification.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`, published Ready under the managed Pi/herdr-core
workflow. The personal profile requires no hosted CI or hosted reviewer.
Merge needs separate user authority.

User decisions (this session):

- Pin `npm:@earendil-works/pi-coding-agent` 1.7.0 (npm `latest`). Its peers
  are satisfied by the existing `pi-claude-bridge` 0.13.0 (`>=1.5.1`) and
  `pi-mcp-adapter` 7.0.0 (`^1.0.0`); its only breaking change removes install
  telemetry, which nothing here uses.
- Keep only Anthropic and OpenAI models. Remove the unused `review-deepseek`
  route, the retired `review-glm` and `review-deepseek` policy roles, the
  `piModels` declaration (it holds only Cloudflare overrides), and the
  `cloudflare-ai-gateway` setup guidance.
- Architecture review moves from Terra to Sol; a new Terra reviewer owns
  simplification.
- One combined PR. No workflow is in flight, so stranding `focused-v2` states
  is accepted.

Out of scope: the `piModels` sync mechanism itself (kept, fixture-tested);
Cloudflare development skills and rules; deleting leftover Cloudflare leaves
or credentials from live `~/.pi/agent/models.json` (AX leaves unowned values
untouched).

## Behavior

Roster, all at medium thinking, one lens per reviewer per canonical catalog:

| Role | Route | Planning | Implementation |
| --- | --- | --- | --- |
| `review-correctness` | `openai-codex/gpt-6.1-sol` | implementation-readiness | diff-review |
| `review-quality` | `claude-bridge/claude-sonnet-5-5` | edge-cases-and-risk | deslop |
| `review-architecture` | `openai-codex/gpt-6.1-sol` | refactoring-opportunities | code-quality-review |
| `review-simplification` (new) | `openai-codex/gpt-6.1-terra` | code-simplifier | code-simplifier |
| `review-contract` | `claude-bridge/claude-sonnet-5-5` | delivery-shape | scrutinize |

Labels: "Sol · Architecture Review" and "Terra · Simplification Review".
Conditional lens routing is unchanged (security and production to
correctness, migration and data to architecture, everything else to
contract). Every lens is assigned exactly once and every group is nonempty in
both phases. The simplification group, not architecture, retains the
independent `code-simplifier` outcome.

Runner state. New states carry `focused-v3` and five review groups. Earlier
markers (`sol-focused-v1`, `focused-v2`) stay readable through `status`;
`tick` and dispatch refuse them with a message naming the current roster.

## Reuse and deviation

Precedent: [model-roster-refresh](model-roster-refresh.md) (roster change and
marker bump) and [pi-1-5-upgrade](pi-1-5-upgrade.md) (Pi pin).

- `ax.config.json` owns the mise Pi pin and managed configs.
- `hooks/pi/routes.json` owns role routes; the launcher and generated herdr
  templates derive from it. Reviewers are not person roles, so templates do
  not change.
- `hooks/pi/policy.ts` owns the role list; `review-simplification` gets the
  existing read-only `review-` prefix policy and no MCP.
- `skills/herdr-orchestration/scripts/workflow-state.ts` owns roles,
  `reviewRoles`, `lensOwners`, the roster marker, and legacy refusal;
  `workflow.ts` owns the reviewer prompt.
- `skills/herdr-orchestration/references/workflow.md` stays the normative
  contract; `docs/ax.md` summarizes.
- Every tracked statement of the current roster outside historical plans and
  archived OpenSpec is updated. No new mechanism.

## Acceptance and proof

First visible proof: under an isolated HOME, `mise exec` Pi 1.7.0 runs the
managed launcher's argument builder and launch for each review role, showing
the fixed route and read-only tools, and a `review-deepseek` launch is
refused.

- Unit tests: routes and labels match the table; worker count is 8; no route
  uses a provider other than `claude-bridge` or `openai-codex`; policy accepts
  `review-simplification` with read tools only and rejects `review-deepseek`;
  lens assignment for both catalogs matches the table; new states carry
  `focused-v3`; `focused-v2` states are refused by `tick`; the documented Pi
  version matches the mise pin.
- Drift proof: a search for `focused-v2` as the current marker, "four
  reviewer", `cloudflare-ai-gateway`, and DeepSeek outside historical plans,
  archived OpenSpec, and legacy-state fixtures returns only intentional
  matches.
- Native hooks (lint, format, typecheck, unit and integration suites), skill
  and charter validation, and `writing-skills` for the changed workflow
  contract.
- After authorized merge: fast-forward the clean `main` worktree, then live
  `pnpm ax sync` and `pnpm ax validate`.

## Delivery boundary and risk

About 13 files and under 600 changed lines; above 15 files or 1,500 lines,
return to Plan. Risks: a reviewer gaining write or MCP tools (prefix policy
plus tests); Sol carrying two of five reviews (accepted by the user).
Rollback: revert through a normal PR and rerun sync from `main`.
