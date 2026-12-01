# Session handoff: work-profile Anthropic routes through Cloudflare AI Gateway

This is a session-handoff brief, not an atomic plan. It lives under
`.agents/plans/` only so it reaches the work machine through Git.

Objective:
On the AX `work` profile only, route every Anthropic-model managed Pi role
through Cloudflare AI Gateway, which forwards upstream to Amazon Bedrock,
instead of the `pi-claude-bridge` subscription bridge. OpenAI roles stay on
`openai-codex`. A work machine set up by bootstrap installs neither Claude Code
nor the bridge. The `personal` profile is unchanged.

Context and accepted decisions:
- Scope is the `work` profile only; `personal` keeps `claude-bridge` and
  Claude Code.
- Every Anthropic model on work (Opus 5.5, Sonnet 5.5, Fable 5.2) goes over
  the gateway to Bedrock. Affected roles: `orchestrator`, `implementer`,
  `author-default`, `author-deep`, `review-quality`, `review-contract`,
  `consult-secondary`.
- GPT-6.1 Sol, GPT-6.1 Terra, and GPT-6 Astra stay on `openai-codex`
  (ChatGPT Enterprise login) for now.
- The five-reviewer roster and lens assignment stay as they are.
- Work bootstrap skips the `claude-code` Homebrew cask and the bridge package
  pre-download.
- The gateway authenticates upstream with a dedicated provider key stored in
  the gateway. The user called it a dedicated "Merck" provider key; confirm
  its exact meaning on the work machine.
- AX still manages no credentials. `CLOUDFLARE_API_KEY`,
  `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_GATEWAY_ID` stay workstation-owned,
  in the environment or Pi `auth.json`.
- Rejected: keeping the bridge on work and redirecting it to the gateway.
  Repository policy strips redirect variables for the bridge on purpose.

Surface / repository:
`ai` repository (AX source). Written from worktree `golden-otter` at
`c71440efc7d5de8944bf1bced2baef2ffc2aa92a`, identical to `main`. Verify against
the receiver's current default branch.

Verified state (at the commit above):
- Route tables `hooks/pi/routes/personal.json` and `hooks/pi/routes/work.json`
  are identical. Both use `claude-bridge/...:medium` for the seven Anthropic
  roles and `openai-codex/...:medium` for the other four.
- `hooks/pi/launch.ts`: `claudeBridgePackage` is `npm:pi-claude-bridge@0.13.0`.
  `launchArguments` adds `-e <bridge>` only when the route provider is
  `claude-bridge`. `launchEnvironment` strips `ANTHROPIC_*` and
  `CLAUDE_CODE_USE_*` only for `claude-bridge`; it strips no `AWS_*`
  variables for any provider. `launchPackages` exports the bridge and MCP
  adapter unconditionally. `scripts/pi-packages-install.ts` installs all of
  them, and `tests/unit/toolchain-pins.test.ts` asserts on them.
- Managed route identity is checked in these places. Apart from the bridge
  checks above, all are provider-agnostic exact string comparisons:
  - `hooks/pi/launch.ts`: `readRoutes`/`parseRoute` accept any
    `provider/model:thinking` spec. `launchRoutes` refuses a launch whose
    routes differ from the installed `routes.json`. `selectRoute` refuses
    `--model`, `--provider`, or `--thinking` overrides outside the route.
  - `hooks/pi/policy.ts` `runtimeDenial` denies when Pi's active
    `model.provider`, `model.id`, or thinking level differs from the
    contract. `hooks/pi/enforcement.ts` runs it on every
    `before_provider_request`. The provider name and model IDs Pi reports for
    the gateway must therefore equal the route's exactly.
  - `skills/herdr-orchestration/scripts/workflow-state.ts` `routesFromTable`
    snapshots every worker route into `state.routes` at `init`. In
    `workflow.ts`, `launchArgv` and `requireTerminal` launch and verify
    workers from that snapshot.
- `ax.config.json`: only `profiles.personal.configs` manages Pi settings
  (`defaultProvider: claude-bridge`, bridge in `packages`) and
  `~/.pi/agent/claude-bridge.json`. `profiles.work` has no `configs`. The
  managed Pi pin is `npm:@earendil-works/pi-coding-agent` `1.7.0`
  (`ax.config.json:120`).
- `tests/unit/pi-routes.test.ts`:
  - Asserts `profiles.work.configs` is undefined.
  - Asserts both tables' author routes are `claude-bridge`.
  - Asserts the orchestrator route is `claude-bridge/claude-opus-5-5:medium`.
  - Asserts every route matches `^(?:claude-bridge|openai-codex)\/`
    (line 177).
  - Asserts no runtime or profile config declares `piModels` and none targets
    `~/.pi/agent/auth.json`.
- Other tests hard-code `claude-bridge`:
  - `tests/unit/pi-enforcement.test.ts`: launch, override, environment, and
    runtime-denial cases.
  - `tests/unit/workflow.test.ts`: fixtures.
  - `tests/unit/skill-rule-eval-contract.test.ts` (around lines 520–535):
    reads the personal table's Fable route. It requires the workflow contract
    and `docs/ax.md` to name that version, with the docs phrase "through the
    Claude bridge".
- `tests/integration/ax-cli.test.ts` (around lines 345–430) syncs a fixture in
  which the work table replaces `claude-bridge/` with a placeholder
  `work-gateway/` provider. It checks that the profile's table and rendered
  `ax-consult-secondary` template follow the selected profile. The same
  fixture also declares a runtime-wide (not profile-scoped) `piModels` config
  targeting `~/.pi/agent/models.json`. That is test precedent only; tracked
  config declares no `piModels`.
- `Brewfile:7` installs `cask "claude-code"` with no profile condition.
  `bin/bootstrap` runs `brew bundle` and
  `pnpm run pi:packages-install` for every profile; it already takes the
  profile as its argument.
- Two contract sources state an unscoped bridge rule:
  - `skills/herdr-orchestration/references/workflow.md` (about lines 124–129)
    says Opus routes use the pinned subscription bridge and forbids gateway
    and Bedrock redirects.
  - `docs/ax.md` (about lines 324–332 and 382–388) says both profiles use the
    bridge, every Claude route uses the bridge with Max-plan 1M context, and
    AX forbids gateway and Bedrock redirects.
- Installed-package evidence, not repo-visible (verified by the requesting
  orchestrator from the installed Pi 1.7.0 package):
  `@earendil-works/pi-ai` `dist/providers/data/cloudflare-ai-gateway.json`
  lists chat models `claude-opus-5-5`, `claude-sonnet-5-5`, and
  `claude-fable-5-2` under provider `cloudflare-ai-gateway` with base URL
  `https://gateway.ai.cloudflare.com/v1/{CLOUDFLARE_ACCOUNT_ID}/{CLOUDFLARE_GATEWAY_ID}/anthropic`
  (Anthropic Messages API). See also `docs/providers.md#cloudflare-ai-gateway`
  and `docs/custom-provider.md` in the installed Pi package. The work
  machine's installed provider, its reported identifiers, and its environment
  handling remain unconfirmed; see Blocked.

Required behavior:
- The work route table sends the seven Anthropic roles through a gateway
  provider. OpenAI routes, labels, and the roster shape stay as they are.
- Launch arguments for gateway roles load no bridge package. The bridge's
  stripping rule still applies on personal.
- On work, ambient `ANTHROPIC_*`, `CLAUDE_CODE_USE_*`, and AWS/Bedrock
  credential variables must not redirect or re-authenticate the gateway
  provider's requests. The receiver chooses the mechanism, such as stripping
  in `launchEnvironment` or showing that Pi's gateway provider ignores them,
  and must prove it.
- Every route-identity check listed under Verified state accepts and verifies
  the gateway provider: the launcher, `runtimeDenial` against the provider
  and model IDs Pi actually reports, and the runner's snapshot and argv
  verification. None refuses the gateway route or lets it pass unchecked.
- Fail closed on work: a missing or invalid `CLOUDFLARE_API_KEY`,
  `CLOUDFLARE_ACCOUNT_ID`, or `CLOUDFLARE_GATEWAY_ID`, a Bedrock access denial
  behind the gateway, or a model absent from the gateway catalog stops the
  managed launch or turn with a clear error. It never falls back to the
  bridge, Anthropic direct, another provider, or another model.
- Gateway-side fallback cannot defeat that rule. AX alone cannot enforce "no
  fallback": Cloudflare AI Gateway fallback or dynamic routing can substitute
  another provider or model, and the provider key lives in gateway
  configuration outside the repository. The gateway's fallback and
  dynamic-routing configuration for this gateway ID must not substitute
  another provider or model for the routed Anthropic models, and a response
  whose reported model differs from the route model is surfaced or denied.
- `docs/ax.md` documents the effective Bedrock context limit for each routed
  model on work, with defined overflow behavior: compaction or a clear error,
  never silent truncation.
- Work bootstrap does not install the `claude-code` cask or pre-download the
  bridge. Personal bootstrap still does both.
- Workflow contract and `docs/ax.md` state the subscription-bridge rule per
  profile. They document the work gateway route, its Bedrock upstream, and
  its workstation-owned credentials.
- Tests that hard-code `claude-bridge` for both tables become profile-aware.

Acceptance:
- The work table routes the seven Anthropic roles through the gateway
  provider; their launch arguments contain no bridge package.
- The personal route table, Pi settings, and bridge config are unchanged.
- The five-reviewer roster and labels keep the same shape on both profiles.
- Work bootstrap installs neither Claude Code nor the bridge; personal still
  installs both.
- The workflow contract and `docs/ax.md` scope the bridge rule per profile and
  document the work gateway route and its credentials.
- Unit and integration tests cover both profiles' tables and launch
  arguments. The route-provider assertion in `tests/unit/pi-routes.test.ts`
  admits the gateway provider on work only.
- Tests prove that the work launch environment cannot redirect or
  re-authenticate the gateway provider, or the receiver records evidence
  that Pi's provider ignores those variables. Tests also prove that
  `runtimeDenial` and the runner's argv verification accept the gateway
  route and deny a mismatch.
- Fail-closed proof: unit coverage where the repository can express it, for
  example a model or provider mismatch is denied rather than substituted.
  On the work machine (local-only), a negative-path check with a bad
  credential and with an absent model each ends in a clear error with no
  fallback.
- Pre-change workflow states behave as the receiver decides below, and that
  behavior is documented.
- A real managed launch of one Anthropic role on the work machine completes a
  turn through the gateway.
- Local-only: the gateway's fallback and dynamic-routing configuration for
  this gateway ID cannot substitute another provider or model for the routed
  Anthropic models, and the model reported in responses matches the route
  model, or a mismatch is surfaced or denied.
- `docs/ax.md` states the effective Bedrock context limit for each routed
  model and its overflow behavior (compaction or a clear error, never silent
  truncation).

User limits:
- Work profile only; personal stays on the bridge with Claude Code.
- OpenAI roles stay on `openai-codex`.
- AX manages no credentials.
- Do not redirect the bridge to the gateway.

Local-only / repo-visible:
- Repo-visible: every file cited under Verified state.
- Local-only to the work machine: the gateway configuration, its Bedrock
  provider key, its fallback and dynamic-routing settings, the Cloudflare
  credentials, Bedrock model access, and the installed Pi provider's actual
  identifiers and environment handling. The real-launch acceptance, the
  gateway-side no-fallback check, and the fail-closed negative paths can only
  be proven there.

Rollback and mixed machines:
- Reverting the work route table and the bootstrap gating restores the bridge
  path on the next work `ax sync` and bootstrap.
- AX never uninstalls. Machines already bootstrapped under work keep Claude
  Code and the bridge package until someone removes them by hand.
- Workflow states initialized before the change hold `claude-bridge` routes
  in `state.routes`. After sync, `launchArgv` still launches workers with the
  old route, and `launchRoutes` refuses it as differing from `routes.json`.
  New worker launches from such a state therefore fail at launch. Sessions
  already running keep their old route until they end.

Blocked (settle on the work machine before design is fixed):
- Gateway endpoint shape for Bedrock. There are two options:
  - (a) An Anthropic-compatible route (gateway `/anthropic` or a custom route
    to Bedrock): use the built-in `cloudflare-ai-gateway` provider and change
    only the route tables and their consumers.
  - (b) A Bedrock-native (Converse) endpoint: add a work-profile custom
    provider in `~/.pi/agent/models.json`, possibly with Bedrock model or
    inference-profile IDs in routes and labels. That reverses the
    "no `piModels`" test and the "work has no configs" test.
- The effective context window on Bedrock for these models. The bridge's
  Max-plan 1M settings do not apply on work.
- The exact meaning of the dedicated "Merck" gateway provider key.
- Precondition: the installed Pi provider's name, catalog model IDs, the
  provider and model identifiers it reports at runtime, and its handling of
  `ANTHROPIC_*` and AWS variables are confirmed on the work machine. If any
  differs from this brief's assumptions, the design returns to the
  receiver's Plan.
- Precondition: the gateway's fallback and dynamic-routing configuration for
  this gateway ID is confirmed unable to substitute another provider or model
  for the routed Anthropic models.

Receiver settles in Plan:
- Pre-change workflow states: keep and document the existing launch-time
  refusal, with `init` of a new state as the remedy, or add an explicit
  runner refusal that names `init` when `state.routes` differs from the
  installed table.

Next: Start the standard workflow from this brief.
