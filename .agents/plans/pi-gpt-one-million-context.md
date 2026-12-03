# GPT routes at an 840K context window

## Objective

Make AX configure Pi so that the three GPT models used by the managed Pi
routes report an 840,000-token context window. Nothing else changes. AX
manages neither `compaction.enabled` nor any `compaction.reserveTokens`
setting. The ~823,616 threshold below assumes two workstation conditions:
automatic compaction is enabled, and the effective reserve is Pi's built-in
16,384-token default, meaning no per-model or global `reserveTokens` override
exists. Under those conditions, compaction starts near 823,616 estimated
context tokens. That is below
the 839,684 input tokens Sol and Astra accepted live on 2026-12-02 and below
their documented 922,000-token input cap. Terra is included on the user's
accepted risk; its Codex input cap is unconfirmed. This applies to both the
`personal` and `work` profiles.

The threshold reduces the chance of reaching a cap but does not guarantee it.
Pi checks estimated context between turns, so a single turn that adds more
than the remaining room can still overflow. For a recognized overflow, Pi
attempts its single compact-and-retry only when automatic compaction is
enabled.

## Accepted scope

This is one atomic plan and its implementation in one final MR. The MR goes to
the work profile's GitLab `origin`, targets `main`, and is reviewed by Nitro.
Hosted CI is not required. Merge, the post-merge live `pnpm ax sync`, and
cleanup each need separate user authority. The base is `calm-cricket` at
`1a72d5a4a348a761aedc30fb810b625d23818ba4`, which equals `origin/main` and
includes MR !267.

Models in scope are exactly those that `hooks/pi/routes/personal.json` and
`hooks/pi/routes/work.json` both map:

- `sol`: `openai-codex/gpt-6.2-sol`
- `astra`: `openai-codex/gpt-6.2-astra`
- `terra`: `openai-codex/gpt-6.1-terra`

Out of scope:

- `~/.pi/agent/settings.json` and every `pi` settings declaration in
  `ax.config.json`. This change adds no `compaction` leaf, global or
  per-model, and does not manage `compaction.enabled`.
- Claude models. Work already reports 1M through the workstation-owned
  `fs-gateway` provider in `models.json`, and personal does through
  `claude-bridge`. Their precedent is in
  [claude-bridge-one-million-context](claude-bridge-one-million-context.md)
  and [fable-5-2-one-m-context](fable-5-2-one-m-context.md).
- Any `fs-gateway` entry. Its models sit in an array, and a managed path
  replaces an array whole.
- `maxTokens`, which stays at the catalog's 128K, and every other model field.
- Live runtime sync from this branch.
- Follow-up, mentioned only: fix `skills/finish/scripts/hosted-probe.ts` so it
  accepts `--reviewer nitro` without required CI. This MR's Finish works
  around it as described in [Finish](#finish).

## Evidence

- Pi catalog (`~/.pi/agent/models-store.json`, Pi 1.7.0) and
  `pi --list-models` give these context windows: gpt-6.2-astra 272K,
  gpt-6.2-sol 500K, gpt-6.1-terra 500K.
- OpenAI API model pages, fetched 2026-12-02:
  - `https://platform.openai.com/docs/models/gpt-6.2-sol` and
    `.../gpt-6.2-astra`: 1,050,000 context, 922,000 max input, and 128,000 max
    output.
  - `.../gpt-6.1-terra`: 1,050,000 context and 128,000 max output. It lists no
    input cap.
- The Codex models page (`https://developers.openai.com/codex/models`) says
  "GPT-6.2 Astra and GPT-6.2 Sol each support a context window of up to 1
  million tokens" through `model_context_window`. The defaults are 500K for
  Sol and 272K for Astra. The page says nothing about a longer context for
  Terra, so Terra's Codex input cap is unconfirmed.
- Pi `docs/compaction.md`: when `compaction.enabled` is true, compaction
  triggers when estimated `contextTokens > contextWindow - reserveTokens`,
  checked between turns, and the default reserve is 16,384. An 840,000 window
  with the default reserve starts compaction near 823,616. On a
  context-overflow error with automatic compaction enabled, Pi compacts and
  retries once.
- Pi 1.7.0 `dist/core/settings-manager.js` resolves
  `compaction.reserveTokens` from a per-model setting, then the global
  setting, before the built-in 16,384 default. A workstation override
  therefore moves the threshold.
- Pi 1.7.0 `dist/core/agent-session.js` returns from `_checkCompaction` when
  compaction is disabled, before overflow recovery. With automatic compaction
  disabled, a recognized overflow gets no compact-and-retry.
- Pi 1.7.0 `dist/cli/list-models.js` lists `modelRuntime.getAvailable()`,
  which filters by auth. Without credentials it prints "No models available",
  so `pi --list-models` cannot show whether the overrides match catalog
  entries in an isolated HOME.
- Pi 1.7.0 `ModelOverrideSchema` accepts `contextWindow`.
- Pi `docs/cli.md`: `--agent-dir <dir>` selects the config directory
  (settings, auth, models) and takes precedence over `PI_CODING_AGENT_DIR`.
- Live `openai-codex` calls on 2026-12-02, run by the user: gpt-6.2-sol and
  gpt-6.2-astra each accepted 839,684 input tokens and returned both the start
  and end markers. Terra is untested above 500K; the user accepts that risk
  and requires no live Terra gate.
- Orchestrator observation: under an isolated HOME with an override-only
  `providers.openai-codex.modelOverrides` `models.json` and no credentials,
  Pi 1.7.0 printed only "No models available", with no parse error.

## Precedent and mechanism check

- `scripts/ax/config-sync.ts` already supports the `piModels` target
  (`~/.pi/agent/models.json`) through inline JSON `managedPaths` in
  `ax.config.json`. A tool may be declared in `runtime.configs` (global) or in
  a profile's `configs`, but not both (`managed_config_duplicate`).
- **Keys that contain `.` work as path segments.**
  - `resolveJsonPaths` in `scripts/ax/json-config.ts` takes `path` as an array
    of strings and rejects only empty keys and `__proto__`, `constructor`, and
    `prototype`.
  - `updateJsonDocument` and `valueAtPath` index each segment as one property
    and never split it.
  - `tests/unit/json-config-sync.test.ts` already syncs the key
    `"workers-ai/@cf/zai-org/glm-5.3"` under
    `providers.cloudflare-ai-gateway.modelOverrides`.

  So no mechanism change is needed.
- `updateJsonDocument` sets only the declared leaves and keeps every other key.
  This includes sibling providers such as `fs-gateway` and other keys in the
  same `modelOverrides` object.
- AX never removes a leaf it stops managing (`docs/ax.md`). A post-merge
  rollback MR therefore does not remove deployed leaves; see
  [Rollback](#rollback).
- Unscoped `pnpm ax status` and `pnpm ax validate` check structure only and do
  not compare file contents (`docs/ax.md`, "Inspect local state offline").
  `pnpm ax configs status` and `pnpm ax configs validate` compare tracked leaf
  values with the local tool config, so they are the drift check for these
  managed leaves.
- `tests/unit/pi-routes.test.ts`, "AX declares no Pi model overrides and
  manages no credentials", requires `piModels` to be undefined everywhere and
  must change with this policy.
  [work-profile-gateway-handoff](work-profile-gateway-handoff.md) records that
  reversing this test is expected once work manages `models.json`.
- `tests/unit/pi-routes.test.ts`, "only the personal profile manages Pi
  provider settings; work manages only the /side extension entry", stays
  unchanged. It still holds, because no `pi` declaration changes, and it pins
  `work.pi.managedPaths` to exactly `[sideExtension]`.

## Decisions

1. **`piModels` is declared once, globally, in `runtime.configs`.** No profile
   declares `piModels` today, and the leaves are identical for both profiles.
   A global declaration applies to every profile with one source of truth, as
   `mise` and `codex` already do. The declaration:

   ```json
   "piModels": {
     "target": "~/.pi/agent/models.json",
     "managedPaths": [
       { "path": ["providers", "openai-codex", "modelOverrides", "gpt-6.1-terra", "contextWindow"], "value": 840000 },
       { "path": ["providers", "openai-codex", "modelOverrides", "gpt-6.2-astra", "contextWindow"], "value": 840000 },
       { "path": ["providers", "openai-codex", "modelOverrides", "gpt-6.2-sol", "contextWindow"], "value": 840000 }
     ]
   }
   ```

   On work, this is the first content AX manages in `models.json`. Everything
   else in that file stays unowned and preserved, including the
   workstation-owned `fs-gateway` provider.

2. **Pi's default compaction reserve applies.** No `settings.json` leaf is
   declared, and AX manages neither `compaction.enabled` nor
   `compaction.reserveTokens`. When automatic compaction is enabled and no
   per-model or global `reserveTokens` override exists on the workstation,
   the 840,000 window and the default 16,384 reserve make Pi compact near
   823,616 estimated tokens. That is below the 839,684 verified input for Sol
   and Astra and below their 922,000 cap. A workstation reserve override
   moves the threshold; disabled automatic compaction removes both the
   threshold and Pi's single compact-and-retry for a recognized overflow.

3. **Terra is in scope without a live gate.** The user accepts that Terra's
   Codex input cap is unconfirmed. The plan, docs, and MR description claim no
   Terra input cap and no verified Terra count above 500K.

4. **Contract test in `tests/unit/pi-routes.test.ts`.** Reuse the existing
   style there: read the real `ax.config.json`, then apply
   `resolveJsonPaths` and `updateJsonDocument`, as the /side extension test
   does. Replace "AX declares no Pi model overrides…" with a test that does
   three things:
   - Require `runtime.configs.piModels` to target `~/.pi/agent/models.json`
     and hold exactly the three `contextWindow` leaves (value 840,000), with no
     profile declaring `piModels`.
   - Require that no declared tool targets `~/.pi/agent/auth.json`. Keep this
     credential assertion.
   - Merge into a seeded document that has an `fs-gateway` provider with a
     `models` array, an unowned key in `openai-codex.modelOverrides`, an
     unowned field beside one in-scope `contextWindow`, and a top-level
     unowned key. Assert that the leaves are written, `maxTokens` is absent,
     and every unowned value is deep-equal to its seed.

5. **Docs in `docs/ax.md`.**
   - Rewrite the "Only the `personal` profile manages Pi providers and models"
     paragraph (about lines 177-184). Personal still owns the bridge and
     provider settings. Both profiles now manage the GPT route models'
     `contextWindow` through global `piModels`. Work still owns its Pi
     provider and model settings, such as `fs-gateway`.
   - Update the sentence "Pi model overrides … use the same form when
     declared" (about line 187) to name the declared GPT overrides.
   - In the work Pi paragraph (about lines 395-402), state that AX manages
     only the three `openai-codex` `contextWindow` leaves in work's
     `models.json`. The workstation keeps owning `fs-gateway` and everything
     else. Keep the existing `fs-gateway` 1,000,000/64,000 guidance.
   - Add a short explanation of the 840K window. When automatic compaction
     is enabled and no per-model or global `compaction.reserveTokens`
     override exists, Pi compacts with its default 16,384 reserve once
     estimated context passes about 824K, checked between turns. For Sol and
     Astra, that is below the 839,684 tokens verified live and their
     documented 922K input cap. Terra's Codex input cap is not documented.
     The threshold is not a guarantee: one turn that adds more than the
     remaining room can still overflow. Pi attempts its single
     compact-and-retry for a recognized overflow only when automatic
     compaction is enabled. AX manages neither `compaction.enabled` nor
     `compaction.reserveTokens`. Name `pnpm ax configs status` and `pnpm ax configs
     validate` as the drift check for these leaves, because unscoped
     `ax status` and `ax validate` do not compare contents.

## Changes

| File | Change |
| --- | --- |
| `ax.config.json` | Add global `piModels`. |
| `tests/unit/pi-routes.test.ts` | Replace the "no Pi model overrides" test per Decision 4. |
| `docs/ax.md` | Make the paragraph updates in Decision 5. |
| `.agents/plans/pi-gpt-one-million-context.md` | Add this plan. The implementer commits it. |

The forecast is 4 files and under 150 changed lines, well under the 15-file,
1,500-line target. `tests/unit/json-config-sync.test.ts` needs no change,
because its fixture already covers dotted and slash keys and preservation of
unowned content. If an unlisted test asserts the old policy, update it and
name it in the report.

## Proof

1. **Unit tests.**
   - RED: change the `pi-routes.test.ts` expectations first and run
     `pnpm exec node --import tsx --test tests/unit/pi-routes.test.ts`. It
     must fail against the old `ax.config.json`.
   - GREEN: edit `ax.config.json` and rerun the same focused test.
   - Run `pnpm run test:unit`.
2. **Isolated profile sync.** Use a temporary HOME and pass `--runtime-root`
   with a temporary path. Never touch the live HOME or the live runtime.
   - Seed `~/.pi/agent/models.json`. For work, give it an `fs-gateway`
     provider with a `models` array of Claude entries, plus one unowned key.
     For personal, give it one unowned provider.
   - Seed `~/.pi/agent/settings.json` with one unowned key, and record it.
   - From this worktree, run `pnpm ax sync --profile personal` in one
     isolated HOME and `pnpm ax sync --profile work` in another.
   - Show the three `contextWindow` leaves written at 840,000 and the unowned
     content that survived. Show that `fs-gateway` is deep-equal to its seed
     and that sync wrote no `compaction` key to `settings.json`.
   - Run `pnpm ax validate` and `pnpm ax configs validate` under each HOME.
     Then run `pnpm ax sync` again and show that it reports no config change.
   - **Pi load check.** Under each isolated HOME, after `pnpm ax sync`, run
     `pi --agent-dir <isolated HOME>/.pi/agent --list-models gpt-6`, which
     needs no credentials. The explicit `--agent-dir` overrides any inherited
     `PI_CODING_AGENT_DIR`, so Pi cannot read live files. Require no schema,
     parse, or validation error for `models.json` or `settings.json`. "No
     models available" is expected without credentials and is not a failure.
     Copy no `auth.json` or other credential into an isolated HOME. This
     check proves only that Pi parses the files, because `--list-models`
     filters by auth.
   - **Credential-free registry readback.** Under each isolated HOME's agent
     dir, after `pnpm ax sync`, resolve `openai-codex/gpt-6.2-sol`,
     `openai-codex/gpt-6.2-astra`, and `openai-codex/gpt-6.1-terra` through
     Pi 1.7.0's own model registry or runtime lookup, not the auth-filtered
     `getAvailable()`. Rediscover the exact unfiltered entry point from the
     installed Pi package. If the isolated agent dir needs the catalog, copy
     the non-secret `~/.pi/agent/models-store.json` into it; copy nothing
     else from the live agent dir. Require `contextWindow` 840000 for each
     ID. The readback helper is task-local proof: keep it outside the
     repository, do not commit it, and give it no credentials.
   - The authenticated `pi --list-models gpt-6` readback stays post-merge in
     step 4.
3. **Native pre-commit hooks** on the final commit. Never pass `--no-verify`.
   Local Review uses the hook suite's evidence.
4. **After merge** (not part of this MR, and only with separate authority):
   from the clean `main` worktree, before the live sync, read
   `~/.pi/agent/models.json` and record, for each in-scope ID, whether
   `providers.openai-codex.modelOverrides.<id>.contextWindow` exists and its
   value, plus whether the `openai-codex`, `modelOverrides`, and `<id>`
   parent objects existed. Record only those values. Then run live
   `pnpm ax sync`, `pnpm ax validate`, and `pnpm ax configs validate` per
   `AGENTS.md`, and run `pi --list-models gpt-6`. Confirm that it shows 840K
   for each in-scope ID, with no `models.json` or `settings.json` error.
   Repeat the readback after any workstation rewrite of `models.json` (see
   [Risks](#risks)).

## Rollback

- **If Pi rejects `models.json` after live sync:** using the pre-sync record
  from proof step 4, restore each in-scope `contextWindow` leaf that existed
  to its prior value, and delete each leaf that AX newly created. Delete a
  parent object only if AX created it and it is now empty. Touch no sibling
  key. Rerun `pi --list-models gpt-6` to confirm Pi loads, and open a
  rollback MR that removes the `piModels` declaration before the next
  `pnpm ax sync`.
- **If the provider stops serving more than 500K for a model:** requests fail
  instead of falling back. Rollback is a normal MR that removes the
  declarations. AX never deletes leaves it stops managing, so after that MR
  each affected workstation must apply the same leaf-only restore or delete,
  without touching sibling settings.

## Finish

`skills/finish/scripts/hosted-probe.ts` refuses `--reviewer nitro` unless
`--ci-policy` is required, and this repository has no required CI. The
runner's hosted repair loop consumes only hosted-probe findings, so it cannot
carry Nitro feedback for this MR. For this MR only, under standing order
`hosted-nitro-manual`:

- Finish publishes the MR Ready, requests Nitro on the published head, and
  reports Nitro's feedback on that head to the user.
- The user has accepted a scoped waiver of the hosted gate for this MR only.
  The waiver does not mark the gate passed.
- If Nitro raises an actionable finding, the workflow stops for the user,
  who decides how to proceed. This plan defines no runner repair path for
  manual Nitro findings.
- The probe fix remains a separate follow-up and is not part of this MR.

## Risks

- A workstation `models.json` may already set
  `providers.openai-codex.modelOverrides.<id>.contextWindow`. AX overwrites
  only those exact leaves, which is the intended ownership; the pre-sync
  record lets rollback restore them.
- A workstation tool may regenerate `~/.pi/agent/models.json` and drop the AX
  leaves. The context window then reverts to the catalog value, which is
  today's behavior. `pnpm ax configs status` and `pnpm ax configs validate`
  report the drift, and the next `pnpm ax sync` re-converges the leaves.
  Unscoped `ax status` and `ax validate` do not compare contents and miss it.
- Compaction is a threshold on estimated context, checked between turns, and
  runs only when automatic compaction is enabled. AX manages neither
  `compaction.enabled` nor `compaction.reserveTokens`. The ~823,616
  threshold assumes the default 16,384 reserve; a per-model or global
  `reserveTokens` override on the workstation moves it. With automatic
  compaction disabled, sessions can grow until the provider rejects a
  request, and Pi skips overflow recovery. A single turn that adds more than
  the remaining room can still overflow; with automatic compaction enabled,
  Pi's single compact-and-retry for a recognized overflow then applies. This has the
  same shape as today's exposure. It is accepted.
- The 922K input cap applies to Sol and Astra only. Their compaction
  threshold of about 824K sits about 16K below the verified 839,684 tokens.
- Terra's Codex input cap is unconfirmed and Terra is untested above 500K. If
  Codex caps Terra below 840K, a long Terra session can fail with an overflow
  before compaction triggers; Pi's compact-and-retry recovery then applies,
  and rollback follows [Rollback](#rollback). The user accepts this risk.
- The larger windows let sessions grow longer before compaction, which uses
  more provider quota per turn.

## Open questions

None. The user approved the 840K window, the default reserve with no
`settings.json` leaves, Terra without a live gate, and the manual Nitro report
under a scoped hosted-gate waiver for this MR.

## Acceptance

- `ax.config.json` declares exactly the three `contextWindow` leaves
  (840,000) in global `piModels` and changes nothing else, including every
  `pi` declaration.
- Under isolated HOMEs, both profile syncs write those leaves, all unowned
  content survives, including work's `fs-gateway`, `settings.json` gains no
  `compaction` key, `pnpm ax configs validate` passes, and
  `pi --agent-dir <isolated HOME>/.pi/agent --list-models gpt-6` reports no
  `models.json` or `settings.json` error, and the task-local unfiltered
  registry readback resolves each in-scope ID with `contextWindow` 840000.
- The focused test passes after RED, `pnpm run test:unit` passes, and the
  native hook suite passes.
- `docs/ax.md` describes the 840K window, the default-reserve compaction near
  824K as a between-turn estimate that applies only when automatic compaction
  is enabled and no `reserveTokens` override exists, states that the single
  compact-and-retry also requires enabled automatic compaction, scopes the 922K cap to Sol and Astra, leaves Terra's cap
  unspecified, and names `pnpm ax configs status` and `pnpm ax configs
  validate` as the drift check.
- The MR description records Terra's accepted unconfirmed cap, the manual
  Nitro report under the scoped hosted-gate waiver, the stop for the user on
  any actionable Nitro finding, that the 840K `pi --list-models gpt-6` readback is post-merge, and
  the pre-sync leaf record and leaf-only rollback.
