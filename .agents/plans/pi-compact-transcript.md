# Managed Pi display defaults

## Objective

Pi sessions on AX-managed machines show less noise without custom code. AX
manages two Pi 1.7.0 settings leaves in both the `personal` and `work`
profiles:

- `hideThinkingBlock: true`: thinking blocks are hidden by default. `Ctrl+T`
  (`app.thinking.toggle`) shows them.
- `quietStartup: "header"`: the startup header with the version and key hints
  stays visible, and Pi hides the model scope line and the loaded-resource
  listing. The value `true` is not used because it also hides the key hints.

Both settings are documented in Pi 1.7.0 `docs/settings.md`, under Model and
thinking and under Terminal and display. Tool output is expanded with the
`app.tools.expand` keybinding (`Ctrl+O`), which has no managed default.

This plan does not authorize merge, deployment, or cleanup.

## Scope

- `ax.config.json`: in `profiles.personal.configs.pi.managedPaths` and
  `profiles.work.configs.pi.managedPaths`, the leaves
  `{ "path": ["hideThinkingBlock"], "value": true }` and
  `{ "path": ["quietStartup"], "value": "header" }`.
- `docs/ax.md`: a short "Pi display defaults" section covering what each leaf
  does, the `Ctrl+T` toggle, global scope, `PI_CODING_AGENT_DIR` and trusted
  project overrides, toggle persistence until the next sync, and manual
  rollback. The profile overview sentence that lists the work profile's Pi
  leaves names all three leaves and links to the new section.
- `tests/unit/skill-rule-eval-contract.test.ts`: a new staged-config test
  asserting that each profile manages exactly one `hideThinkingBlock: true`
  leaf and one `quietStartup: "header"` leaf.
- `tests/unit/pi-routes.test.ts`: the work-profile `deepEqual` on the whole
  `configs.pi` object lists the side extension and both new leaves, and its
  title names them.
- `.agents/plans/pi-compact-transcript.md`: this plan.

## Non-goals

- No custom rendering, message type, or tick delivery change.
- No change to the watcher, wake path, or orchestration runner.
- No Pi upgrade, re-pin, dependency, manifest, or lockfile change. Pi stays
  on 1.7.0.
- No other Pi setting and no keybinding change.

## Design and precedent

- Canonical owner: AX config sync of exact JSON leaves through
  `profiles.<profile>.configs.pi.managedPaths`, targeting
  `~/.pi/agent/settings.json`. It already manages `defaultThinkingLevel`,
  `extensions`, and `retry.*`. Both new leaves use the plain scalar form,
  with no `merge` mode.
- Test owners: the staged-config scenarios in
  `tests/unit/skill-rule-eval-contract.test.ts` cover managed leaves across
  profiles, and `tests/unit/pi-routes.test.ts` owns the exact work-profile Pi
  config shape.
- No new mechanism, script, or file is introduced.

## Risks

- **Global scope.** The leaves also change plain Pi sessions on the machine.
  This is intended and documented.
- **Toggle persistence.** A user's `Ctrl+T` choice lasts only until the next
  sync. This is documented as expected behavior.
- **Rollback is manual.** Sync never deletes leaves, so a revert leaves both
  values in place until a person removes them. This is documented.

## Acceptance and proof

1. **Diff scope.** The effective diff against `main` touches only the five
   paths in Scope.
2. **Unit tests.** `pnpm run test:unit` passes, including the new
   staged-config test and the updated `pi-routes.test.ts` assertion.
3. **Isolated config sync.** With `HOME` and the AX runtime root both
   isolated, sync for `personal` and `work` leaves the isolated
   `~/.pi/agent/settings.json` holding `hideThinkingBlock: true` and
   `quietStartup: "header"` while preserving a pre-seeded unowned key. The
   live runtime and live `~/.pi` are untouched.
4. **Pi 1.7.0 startup.** A plain `pi` session on the isolated agent directory
   shows the header with version and key hints, no model scope line or
   loaded-resource listing, hides a thinking block after a turn, and shows it
   after `Ctrl+T`.
5. **Docs.** The edited `docs/ax.md` section receives a `doc-smith` pass.
   `writing-skills` is not required, because no skill, agent, instruction, or
   rule source changes.

## Delivery shape

One atomic plan and one final MR on the work profile's GitLab `origin`,
targeting `main`, with Nitro required and no hosted CI.
