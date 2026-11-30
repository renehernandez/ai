# Every Claude bridge route uses 1M context

## Objective

Managed Opus and Sonnet sessions use the 1M context the Max plan includes, as
Fable already does. Today AX pins `claude-opus-5-5` and `claude-sonnet-5-5` to
200K through the bridge's `provider.forceTwoHundredK`, a conservative choice
the Opus daily-driver plan deferred until the subscription tier and bridge
behavior were verified.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. The person authorized Review and merge, and asked for every
model to run at 1M. This is the first of three changes; plan-author workers
and the degraded-reviewer stop follow separately.

## Behavior

- The personal profile's managed `provider.forceTwoHundredK` leaf becomes
  `[]`. Keeping the leaf, rather than removing it, makes sync clear the
  earlier cap from an existing `claude-bridge.json`.
- `provider.plan` stays `max` and `provider.longContextExtraUsage` stays
  `false`, so 1M comes only from the plan, never Extra Usage.
- The work profile manages no bridge settings and is unchanged.

## Evidence

The pinned `pi-claude-bridge` 0.13.0 lists `claude-opus-5-5`,
`claude-sonnet-5-5`, and `claude-fable-5-2` among models measured to serve 1M
(`MEASURED_ONE_M` in `src/models.ts`): Sonnet 5.5 on every plan, Opus 5.5 and
Fable 5.2 on Max. A model outside `forceTwoHundredK` in that set requests its
`[1m]` id and registers a 1M window with Pi.

## Reuse

`ax.config.json` stays the only owner of bridge settings; the existing
replace-leaf JSON sync applies the empty list.

## Proof

- Unit tests: the managed leaf is `[]`, the plan stays `max`, Extra Usage stays
  off, and `docs/ax.md` states that every Claude route uses 1M.
- Native hooks: lint, format, charter and skill validation, full test suite.
- After merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`, and read back `claude-bridge.json`.

## Delivery boundary and risk

Five files, under 60 changed lines. Larger windows let sessions grow longer
before compaction, which uses more of the plan's usage limits per turn. If
Claude Code stops serving 1M for a model on this plan, requests fail rather
than fall back; restoring the model to the leaf through a normal PR reverts
it.
