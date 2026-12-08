// charter-contracts: lifecycle-authority, stack-delivery
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { read, readToml } from "../../scripts/charter-validator-reader.ts";

const root = process.cwd();

test("RED authority: portable instructions do not select a checkout runner", () => {
  assert.doesNotMatch(
    read("instructions/AGENTS.md"),
    /`(?:pnpm|vp (?:exec|run|install))|node_modules\/\.bin/,
  );
  assert.doesNotMatch(read("rules/command-and-tools.md"), /(?:pnpm|vp run) ax/);
});

test("GREEN authority: checkout guidance selects vp without changing portable AX routing", () => {
  const localRules = read("rules/project-local.md");
  for (const text of [read("AGENTS.md"), localRules]) {
    assert.match(text, /`vp run <script>`/);
    assert.match(text, /`vp exec <tool>`/);
    assert.match(text, /`vp install`/);
    assert.match(text, /`vp run ax \.\.\.`/);
  }
  assert.match(localRules, /`mise run setup` and `bin\/bootstrap`/);
  assert.match(localRules, /`vp test` runs Vitest/);
  const portableAx = read("rules/command-and-tools.md");
  assert.match(portableAx, /`ax sync --profile <name>`/);
  assert.match(portableAx, /`ax shim install`/);
});

test("RED authority: ordinary language is not an OpenSpec adapter invocation", () => {
  const rule = read("rules/docs-and-specs.md");
  assert.match(rule, /Ordinary language routes through the five modes/);
  assert.match(
    rule,
    /do not infer\s+them from ordinary requests to explore, plan, implement, review, finish, or\s+archive work/,
  );
  assert.doesNotMatch(rule, /`\/opsx:\*`/);
});

test("GREEN authority: explicitly invoking a Pi OpenSpec prompt selects the matching adapter", () => {
  assert.match(
    read("rules/docs-and-specs.md"),
    /Pi's `\/opsx-\*` commands are explicit developer commands/,
  );
  assert.match(
    read("openspec/specs/agent-workflow-modes/spec.md"),
    /invokes a Pi `\/opsx-\*` command\s*- \*\*THEN\*\* that adapter may run/,
  );
  for (const id of ["apply", "archive", "explore", "propose"]) {
    assert.match(
      read(`.agents/commands/opsx/${id}.md`),
      new RegExp(
        `Invoke only as /opsx-${id}; do not infer from ordinary language`,
      ),
    );
  }
});

test("RED authority: starting a managed planner does not grant Plan writes in Explore", () => {
  const instructions =
    read("instructions/AGENTS.md")
      .split("## Managed Pi delivery")[1]
      ?.split("## Provider policy")[0] ?? "";
  assert.doesNotMatch(instructions, /New Herdr spaces start `plan`/);
  assert.doesNotMatch(
    read("skills/herdr-orchestration/references/workflow.md"),
    /templates start `plan`|It does discovery,\s+writes `\.agents\/plans/,
  );
});

test("GREEN authority: the managed planner stays read-only in Explore and writes a plan only in Plan", () => {
  assert.match(
    read("instructions/AGENTS.md"),
    /start `planner`, a session role, not a lifecycle mode\.\s+Use it for read-only exploration and web research/,
  );
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    workflow,
    /In Explore it\s+reports findings in chat without writing/,
  );
  assert.match(
    workflow,
    /writes `\.agents\/plans\/<slug>\.md` only in Plan, after\s+settling material decisions in conversation/,
  );
});

test("GREEN authority: managed Pi workflow keeps Ready publication separate from merge", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(workflow, /Merge requires separate\s+user authority/);
  assert.match(workflow, /Repair up to three times total/);
  assert.match(
    read("rules/git-and-review.md"),
    /Missing, failed, or stale required evidence\s+does not pass\./,
  );
  assert.match(
    read("skills/execute/SKILL.md"),
    /managed Pi orchestrators delegate them via runner `handoff`/,
  );
  assert.match(workflow, /direct unmanaged Pi sessions/);
  assert.match(workflow, /source fingerprint/);
  assert.match(
    workflow,
    /empty\s+required-check response remains failed evidence/,
  );
  assert.match(
    read("rules/git-and-review.md"),
    /personal.*GitHub `origin` with neither required hosted CI nor an automated hosted reviewer/,
  );
  assert.match(
    read("rules/git-and-review.md"),
    /work.*GitLab `origin` with Nitro/,
  );
  assert.match(
    read("skills/herdr-orchestration/scripts/workflow-state.ts"),
    /Publication requires the exact target-base SHA/,
  );
});

test("RED authority: hosted deadline and rate limits never grant a passing verdict", () => {
  assert.match(
    read("rules/git-and-review.md"),
    /Never fan out recovery probes or treat a 429 as clean,\s+failed, or terminal feedback/,
  );
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(workflow, /a late result cannot complete the gate/i);
  assert.match(
    workflow,
    /GitHub rate-limit 403 is an `awaiting-user` probe result/,
  );
});

test("RED authority: the general size rule does not adopt this repository's limits", () => {
  const policy = read("rules/git-and-review.md");
  assert.doesNotMatch(policy, /3,000 changed lines/);
  assert.doesNotMatch(
    policy.split("## AI repository delivery")[0],
    /1,500.changed.lines/,
  );
});

test("GREEN authority: the general size rule keeps its own cap outside this repository", () => {
  assert.match(
    read("rules/git-and-review.md"),
    /More than 15 files or 1,000 changed\s+lines returns to Plan/,
  );
});

test("RED authority: naming the Herdr space grants read-only modes no repository, tracker, or provider write", () => {
  const startup = read("rules/session-startup.md");
  const naming = startup.slice(startup.indexOf("## Herdr space name"));
  assert.doesNotMatch(
    naming.slice(0, naming.indexOf("\n## ", 1)),
    /\b(?:commit|push|publish|edit files|write files)\b/i,
  );
  assert.doesNotMatch(startup, /\| Explore \|[^\n]*Herdr/);
});

test("GREEN authority: the Herdr space rename is local UI state allowed in every mode", () => {
  const startup = read("rules/session-startup.md");
  assert.match(
    startup,
    /local Herdr UI state, not repository, tracker, or provider\s+state/,
  );
  assert.match(startup, /every mode, including Explore and Review/);
  assert.match(
    startup,
    /\| Explore \| Confirm read-only authority; create no repository, tracker, or provider state\. \|/,
  );
});

test("GREEN authority: the managed orchestrator works through runner ticks and workers stop at their report", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    workflow,
    /Only the orchestrator\s+receives workflow ticks or runs mutating runner actions/,
  );
  assert.match(
    workflow,
    /verifies, commits through native hooks, reports, then\s+stops/,
  );
  assert.match(workflow, /`tick`\s+is\s+the\s+only\s+way\s+to\s+record/i);
  assert.match(workflow, /`unchanged`[\s\S]*no\s+user-visible\s+message/);
  assert.match(workflow, /effective\s+standing\s+orders/i);
  assert.match(
    workflow,
    /Implementer agent calls still use the read-only Herdr allow-list/,
  );
});

test("RED authority: the managed implementer no longer owns review, publication, or hosted repair", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.doesNotMatch(
    workflow,
    /implementation owner (?:evaluates|must assess|follows Execute)/i,
  );
  assert.doesNotMatch(workflow, /planning session remains available/i);
  assert.doesNotMatch(
    read("skills/herdr-orchestration/scripts/workflow.ts"),
    /Ready publication through Finish, one hosted feedback repair batch/,
  );
  assert.match(
    workflow,
    /do not automatically rerun\s+reviewers|Do not start a second\s+review round/i,
  );
});

test("GREEN authority: managed Pi workflow degrades reviewer outages and scopes waivers without granting terminal actions", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const finish = read("skills/finish/SKILL.md");

  assert.match(workflow, /Missing evidence is a note, not a pass or waiver/);
  assert.match(
    workflow,
    /Review outcomes cover each assigned lens exactly once/,
  );
  assert.match(
    workflow,
    /generic draft and local re-review defaults do not apply/,
  );
  assert.match(workflow, /never merges it/);
  assert.match(
    implementation,
    /failed or degraded non-absolute quality evidence/i,
  );
  assert.match(
    implementation,
    /one exact action and current artifact or head/i,
  );
  assert.match(finish, /waiver preserves failed evidence/i);
  assert.match(finish, /grants no terminal authority/i);
  assert.match(finish, /preserve human-owned body sections/i);
  assert.match(
    finish,
    /Descriptions state[\s\S]*verification[\s\S]*actionable gaps/i,
  );
  assert.match(finish, /Verify live state/i);
  assert.match(finish, /allowed, manual, skipped, and absent jobs/i);
  assert.match(
    finish,
    /exact-action gate[\s\S]*current HEAD[\s\S]*grants no authority/i,
  );
});

test("RED authority: scoped gate waivers cannot convert failed evidence into a pass", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  const finish = read("skills/finish/SKILL.md");

  assert.doesNotMatch(workflow, /waiver (?:marks|records).*as passed/i);
  assert.doesNotMatch(finish, /gate disposition grants.*authority/i);
});

test("RED authority: this repository does not force personal publication through GitLab", () => {
  const policy = read("rules/git-and-review.md");
  assert.doesNotMatch(
    policy,
    /This repository publishes through GitLab `origin`/,
  );
  assert.match(policy, /If profile and origin disagree, resolve/);
});

test("RED authority: absent CI does not create a publication policy", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.doesNotMatch(workflow, /an empty check list establishes/i);
  assert.match(
    workflow,
    /empty\s+required-check response remains failed evidence/,
  );
  assert.match(
    read("skills/finish/scripts/github-feedback.ts"),
    /Skipped required CI needs policy disposition/,
  );
});

test("RED authority: the native check-command example does not name the removed Biome linter", () => {
  const infrastructure = read("rules/ci-infra-and-cloudflare.md");
  assert.doesNotMatch(infrastructure, /biome check/);
});

test("GREEN authority: the native check-command example names vp check behind a purpose-specific name", () => {
  const infrastructure = read("rules/ci-infra-and-cloudflare.md");
  assert.match(
    infrastructure,
    /native command uses `check`, such as `vp check` or `git diff --check`, keep the native command invocation but wrap it in a purpose-specific job, hook, or script name/,
  );
});

test("GREEN authority: Finish consumes description acceptance without owning its content rules", () => {
  const finish = read("skills/finish/SKILL.md");
  assert.match(finish, /Apply `change-request-create` description acceptance/);
  assert.match(
    finish,
    /before review requests after behavior-changing repairs and before readiness/,
  );
  assert.doesNotMatch(finish, /## Relevant changes/);
});

test("RED authority: Linear provider routing does not force the CLI or block an available integration", () => {
  const commands = read("rules/command-and-tools.md");
  const linearis = read("skills/linearis/SKILL.md");
  const overview = read("skills/linear-project-overview/SKILL.md");
  const breakdown = read("skills/linear-breakdown/SKILL.md");
  const surfaceRouting = read("rules/agent-surface-routing.md");
  const gitRule = read("rules/git-and-review.md");

  for (const providerSurface of [
    commands,
    linearis,
    overview,
    breakdown,
    surfaceRouting,
    gitRule,
  ]) {
    assert.doesNotMatch(providerSurface, /CLI-only routing/i);
    assert.doesNotMatch(
      providerSurface,
      /Do not use (?:a )?Linear MCP, app, or plugin fallback/i,
    );
    assert.doesNotMatch(providerSurface, /sole Linear provider adapter/i);
  }
});

test("GREEN authority: Linear uses the connected integration before the Linearis fallback", () => {
  const commands = read("rules/command-and-tools.md");
  const linearis = read("skills/linearis/SKILL.md");
  const overview = read("skills/linear-project-overview/SKILL.md");
  const breakdown = read("skills/linear-breakdown/SKILL.md");
  const surfaceRouting = read("rules/agent-surface-routing.md");
  const gitRule = read("rules/git-and-review.md");

  assert.match(commands, /Linear MCP or app integration first/i);
  assert.match(commands, /Fall back to `linearis`/i);
  assert.match(commands, /Do not require integration\s+reauthentication/i);
  assert.match(linearis, /fallback adapter for Linear/i);
  assert.match(linearis, /authenticated fallback/i);
  assert.match(
    linearis,
    /^description: .*unavailable, unauthenticated, or lacks a required operation.*authenticated linearis CLI\.$/m,
  );
  for (const semanticOwner of [overview, breakdown]) {
    assert.match(semanticOwner, /Linear MCP or app integration first/i);
    assert.match(semanticOwner, /Fall back to\s+`linearis`/i);
    assert.match(semanticOwner, /^allowed-tools: .*mcp__linear__\*/m);
    assert.doesNotMatch(
      semanticOwner,
      /^allowed-tools: .*mcp__codex_apps__linear_\*/m,
    );
  }
  assert.match(overview, /native project document owns design content/i);
  assert.match(overview, /`doc-smith` assists/i);
  assert.match(surfaceRouting, /selection follows.*command-and-tools\.md/is);
  assert.match(surfaceRouting, /`linearis` supplies fallback CLI mechanics/i);
  assert.match(gitRule, /through the selected Linear provider route/i);
});

test("the five affected automation prompts omit retired harness references", () => {
  const monitor = "automations/monitor-ship-pr-threads/automation.toml";
  for (const path of [
    "automations/fillario-repo-health-brief/automation.toml",
    "automations/fillario-bug-opportunities/automation.toml",
    "automations/fillario-refactoring-opportunities/automation.toml",
    "automations/cross-repo-agent-docs-health-brief/automation.toml",
    monitor,
  ]) {
    const { prompt } = readToml(path);
    assert.ok(typeof prompt === "string", path);
    const text =
      path === monitor
        ? prompt.replace("`codex/file-objects-refactor`", "")
        : prompt;
    assert.doesNotMatch(text, /claude|codex|openai\.yaml/iu, path);
  }
});

test("RED authority: consumers do not redefine the accepted-proposal contract or magic confirmation words", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const entrypoint = read("AGENTS.md");
  const portableEntrypoint = read("instructions/AGENTS.md");
  const plan = read("skills/plan/SKILL.md");
  const planContract = read("skills/plan/scripts/plan-contract.ts");
  const execute = read("skills/execute/SKILL.md");
  const review = read("skills/review/SKILL.md");
  const finish = read("skills/finish/SKILL.md");
  const finishContract = read("skills/finish/scripts/finish-contract.ts");
  const gitRule = read("rules/git-and-review.md");

  for (const consumer of [
    entrypoint,
    portableEntrypoint,
    plan,
    execute,
    review,
    finish,
    gitRule,
  ]) {
    assert.doesNotMatch(
      consumer,
      /^## Resolve authority from accepted proposals$/m,
    );
    assert.doesNotMatch(consumer, /An accepted proposal is the outcome/);
  }
  for (const text of [
    implementation,
    entrypoint,
    portableEntrypoint,
    plan,
    execute,
    finish,
    gitRule,
  ]) {
    assert.doesNotMatch(text, /immediate `proceed`.*merge authority/is);
    assert.doesNotMatch(text, /standalone or ambiguous `proceed`/i);
  }
  assert.doesNotMatch(
    implementation,
    /Merge,\s+deployment, and cleanup require explicit language/i,
  );
  assert.doesNotMatch(
    implementation,
    /abandoned or superseded[\s\S]*(?:may|can) be marked complete/i,
  );
  assert.doesNotMatch(planContract, /mayMarkComplete/);
  assert.doesNotMatch(finish, /\| `(?:implement|merge|deploy|clean up)/);
  assert.doesNotMatch(execute, /owns provider mutation/i);
  assert.doesNotMatch(finishContract, /merge:\s*!mergeDenied\s*&&\s*merge/);
  assert.doesNotMatch(
    finish,
    /Review agents? (?:may|should) establish (?:another|a competing) poller/i,
  );
});

test("GREEN authority: one canonical accepted-proposal owner supplies checkpoints and terminal boundaries", () => {
  const charter = read("rules/agent-development-workflow-charter.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const planContract = read("skills/plan/scripts/plan-contract.ts");
  const entrypoint = read("AGENTS.md");
  const portableEntrypoint = read("instructions/AGENTS.md");
  const plan = read("skills/plan/SKILL.md");
  const execute = read("skills/execute/SKILL.md");
  const review = read("skills/review/SKILL.md");
  const finish = read("skills/finish/SKILL.md");
  const finishContract = read("skills/finish/scripts/finish-contract.ts");
  const gitRule = read("rules/git-and-review.md");

  assert.match(
    implementation,
    /^## Resolve authority from accepted proposals$/m,
  );
  assert.match(
    implementation,
    /An\s+accepted proposal is the outcome and bounded action path/,
  );
  assert.match(
    implementation,
    /selected delivery shape\s+supplies its normal checkpoint/,
  );
  assert.match(
    implementation,
    /abandoned or superseded[\s\S]*return it to Plan[\s\S]*explicit disposition/i,
  );
  assert.match(planContract, /return "plan_disposition"/);
  assert.match(
    implementation,
    /Apply the accepted scope and low-risk defaults/,
  );
  assert.match(implementation, /Reclassify each new user message/);
  assert.match(
    implementation,
    /observation, correction, question, or diagnostic fact.*does not authorize a broader inferred action/is,
  );
  assert.match(implementation, /restacking or reconciling several\s+MRs/);
  assert.match(
    implementation,
    /closing, canceling, superseding, or abandoning an existing PR\/MR/,
  );
  assert.match(
    implementation,
    /Narrow investigation.*contract-preserving fixes remain authorized/is,
  );
  assert.match(implementation, /no confirmation word has\s+special authority/);
  assert.match(charter, /Authority follows the outcome and action path/);

  for (const consumer of [
    entrypoint,
    portableEntrypoint,
    plan,
    execute,
    review,
    finish,
  ]) {
    assert.match(consumer, /investigation-and-implementation\.md/);
  }
  assert.match(
    finishContract,
    /change\.classification === "patch-equivalent"[\s\S]*return authorized;[\s\S]*return \[\];/,
  );
  assert.match(
    finishContract,
    /const merge =[\s\S]*&&\s*!mergeDenied;[\s\S]*\n\s*merge,/,
  );
  assert.match(implementation, /one unambiguous.*MR and is\s+consumed/is);
  assert.match(
    implementation,
    /multi-MR sequence\s+requires the user's own aggregate or sequential scope/is,
  );
  assert.match(
    implementation,
    /material.*change invalidates authority.*effective diff changed/is,
  );
  assert.match(gitRule, /one exact action and target/);
  assert.match(gitRule, /No confirmation word has\s+special authority/);
  assert.doesNotMatch(gitRule, /immediate `proceed`.*merge/is);
  assert.match(gitRule, /exactly one monitor owner per MR/i);
  assert.match(finish, /one monitor owner for each MR/i);
});

test("GREEN authority: live mutation execution is executor-bound instead of inferred from planning", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const infrastructure = read("rules/ci-infra-and-cloudflare.md");

  assert.match(
    implementation,
    /Planning, documenting, recommending, or accepting a plan that contains a live\s+infrastructure mutation does not authorize executing it/is,
  );
  assert.match(
    implementation,
    /first-person user ownership.*reserves that action to the user and\s+excludes the agent/is,
  );
  assert.match(
    implementation,
    /exact\s+live mutation, its target environment or workspace, and the agent as\s+executor/is,
  );
  assert.match(
    implementation,
    /exact\s+assignment names the agent as executor, whether in the same message or later/is,
  );

  assert.match(
    infrastructure,
    /`terraform apply`.*`terraform destroy`.*`terraform import`.*mutating\s+`terraform state` operations.*Terraform tests that create real resources\s+are live infrastructure mutations/is,
  );
  assert.match(
    infrastructure,
    /Apply the executor-bound live-mutation\s+contract in `investigation-and-implementation\.md`/is,
  );
  assert.doesNotMatch(
    infrastructure,
    /Before running one of those commands.*separately presented exact/is,
  );
  assert.match(
    infrastructure,
    /`terraform fmt`, `terraform validate`, and `terraform plan` do not authorize\s+a live mutation/is,
  );
  assert.doesNotMatch(
    infrastructure,
    /explicit user confirmation before running `terraform apply`/i,
  );
});

test("RED authority: technical readiness cannot replace explicit POC disposal authority", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const finish = read("skills/finish/SKILL.md");

  assert.doesNotMatch(implementation, /automatically close(?:s|d)? .*POC/i);
  assert.match(
    implementation,
    /POC disposal require.*exact action and target/is,
  );
  assert.match(finish, /exact POC-disposal action and artifact/i);
  assert.match(finish, /closes unmerged/i);
  assert.match(finish, /durable learnings are reconciled/i);
});

test("RED authority: an accepted POC does not stop for renewed permission at review barriers", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const execute = read("skills/execute/SKILL.md");
  const finish = read("skills/finish/SKILL.md");

  for (const text of [implementation, execute]) {
    assert.doesNotMatch(
      text,
      /first-objective[^\n]*checkpoint[^\n]*(?:await|requires?) user (?:acceptance|approval)/i,
    );
  }
  assert.doesNotMatch(
    finish,
    /completed-POC Review checkpoint.*before.*publication/is,
  );
});

test("GREEN authority: accepted POC review barriers resume through draft publication", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const execute = read("skills/execute/SKILL.md");
  const finish = read("skills/finish/SKILL.md");

  for (const text of [implementation, execute]) {
    assert.match(
      text,
      /first-objective.*phase barrier.*not a user\s+approval checkpoint/is,
    );
    assert.match(
      text,
      /passing\s+checkpoint.*resume.*accepted\s+POC.*without\s+renewed\s+permission/is,
    );
    assert.match(
      text,
      /contract-preserving findings.*Execute.*material.*Plan/is,
    );
  }
  assert.match(finish, /completed hook-clean POC.*publish.*draft/is);
  assert.match(finish, /request hosted review/is);
  assert.match(finish, /completed-code Review/is);
  assert.match(
    finish,
    /completed-POC Review.*technical readiness.*not.*initial draft publication/is,
  );
  assert.match(
    finish,
    /phase barrier.*not.*renewed user-permission checkpoint/is,
  );
});

test("RED authority: a passing Nitro receipt cannot bypass Finish semantic review", () => {
  const finish = read("skills/finish/SKILL.md");

  assert.doesNotMatch(
    finish,
    /a passing deterministic raw receipt is sufficient/i,
  );
  assert.match(finish, /necessary\s+but\s+insufficient/i);
});

test("RED authority: no-CI policy is not inferred or enabled for any required reviewer", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.doesNotMatch(workflow, /CI `none` needs a required reviewer/);
  const nitro = read("rules/fullscript/nitro-review.md");
  assert.doesNotMatch(
    nitro,
    /(?:infer|record) `ci: none` from a missing pipeline/,
  );
  assert.match(nitro, /never\s+infer it from a missing pipeline/);
});

test("RED authority: the Nitro request does not own target-base validation", () => {
  assert.doesNotMatch(
    read("skills/finish/scripts/hosted-probe.ts"),
    /targetBase|--target-base/,
  );
});

test("GREEN authority: a no-CI policy still requires exact-head Nitro before Ready delivery completes", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    workflow,
    /with a\s+required Nitro reviewer, the gate\s+still monitors feedback/i,
  );
  assert.match(workflow, /runner builds the probe from the recorded policy/i);
  const finish = read("skills/finish/SKILL.md");
  assert.match(
    finish,
    /use `--ci-policy none` to monitor only exact-head\s+Nitro/,
  );
  assert.match(finish, /Missing Nitro evidence blocks Fast completion/);
  assert.match(
    read("skills/finish/scripts/hosted-probe.ts"),
    /version\?\.head_commit_sha === head/,
  );
});

test("RED semantic-delivery: obsolete automatic stack propagation paths remain absent", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md");
  const commandReference = read(
    "skills/glab-stacked-diffs/references/command-reference.md",
  );
  const troubleshooting = read(
    "skills/glab-stacked-diffs/references/troubleshooting.md",
  );

  for (const text of [stacked, commandReference, troubleshooting]) {
    assert.doesNotMatch(
      text,
      /new-stack publication (?:is |remains )?blocked/i,
    );
    assert.doesNotMatch(
      text,
      /(?:atomic|atomically).{0,80}(?:affected chain|descendant)/is,
    );
  }
  assert.doesNotMatch(
    implementation,
    /GitLab snapshots.*(?:run|start|execute) concurrently/is,
  );
});

test("GREEN semantic-delivery: budgets exempt removal-only work and preserve semantic exceptions", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const git = read("rules/git-and-review.md");
  const review = read("skills/review/SKILL.md");

  for (const text of [implementation, git]) {
    assert.match(text, /removal-only/i);
    assert.match(text, /10 (?:changed\s+)?files/);
    assert.match(text, /500\s+(?:changed\s+lines|additions)/);
    assert.match(text, /15 files/);
    assert.match(text, /1,000 changed\s+lines/);
  }
  assert.match(review, /canonical delivery budgets/);
  assert.match(review, /investigation-and-implementation\.md/);
  assert.match(implementation, /accepted outcome/i);
  assert.match(implementation, /unsafe-to-split/i);
  assert.match(
    implementation,
    /Contract-preserving rebases.*preserve an accepted semantic exception/is,
  );
  assert.match(git, /non-removal.*more than 50.*files is prohibited/is);
});

test("RED semantic-delivery: agent publication guidance contains no force-push escape", () => {
  const entrypoint = read("AGENTS.md");
  const portableEntrypoint = read("instructions/AGENTS.md");
  const git = read("rules/git-and-review.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md");

  for (const text of [entrypoint, portableEntrypoint, git, implementation]) {
    assert.doesNotMatch(text, /Force-push only for/i);
    assert.doesNotMatch(text, /authorized history rewrite/i);
  }
  assert.doesNotMatch(stacked, /Agents may run `glab stack sync`/i);
});

test("GREEN semantic-delivery: stack publication is additive and preserves only-child promotion", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const git = read("rules/git-and-review.md");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md");
  const workflows = read("skills/glab-stacked-diffs/references/workflows.md");
  const entrypoint = read("AGENTS.md");
  const portableEntrypoint = read("instructions/AGENTS.md");

  assert.match(implementation, /one after another|sequential/i);
  assert.match(git, /one after another|sequential/i);
  for (const text of [entrypoint, portableEntrypoint, git, implementation]) {
    assert.match(text, /never force-push/i);
    assert.match(text, /merge.*target branch|target branch.*merg/is);
    assert.match(text, /human-owned.*rewrite|rewrite.*user/is);
  }
  assert.match(stacked, /real-diff draft MRs sequentially/i);
  assert.match(stacked, /Do not restack\s+descendants/i);
  assert.match(stacked, /retarget only its immediate child/i);
  assert.match(stacked, /ordinary push/i);
  assert.match(workflows, /Publish real diffs sequentially/i);
  for (const text of [implementation, git, stacked, workflows]) {
    assert.match(text, /immediate\s+child/i);
    assert.match(text, /predecessor.*merge|merge.*predecessor/is);
  }
  assert.match(workflows, /Do not amend a published MR/i);
  assert.match(workflows, /Never create an empty placeholder MR/i);
  assert.match(
    implementation,
    /30\s+seconds after one snapshot completes.*different MR's snapshot/is,
  );
  assert.match(git, /five minutes\s+after the prior snapshot completes/i);
});

test("RED authority: workflow pressure cannot return an already-ready MR to draft", () => {
  const entrypoint = read("AGENTS.md");
  const portableEntrypoint = read("instructions/AGENTS.md");
  const git = read("rules/git-and-review.md");
  const finish = read("skills/finish/SKILL.md");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md");
  const workflows = read("skills/glab-stacked-diffs/references/workflows.md");

  for (const text of [
    entrypoint,
    portableEntrypoint,
    git,
    finish,
    stacked,
    workflows,
  ]) {
    assert.doesNotMatch(text, /return an already-ready (?:PR|MR) to draft/i);
  }
  assert.doesNotMatch(workflows, /leave the child draft/i);
  assert.doesNotMatch(workflows, /leaves it and changed descendants draft/i);
});

test("GREEN authority: ready state is preserved while current-head gates still block merge", () => {
  const entrypoint = read("AGENTS.md").replace(/\s+/g, " ");
  const portableEntrypoint = read("instructions/AGENTS.md").replace(
    /\s+/g,
    " ",
  );
  const git = read("rules/git-and-review.md").replace(/\s+/g, " ");
  const finish = read("skills/finish/SKILL.md").replace(/\s+/g, " ");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md").replace(
    /\s+/g,
    " ",
  );
  const workflows = read(
    "skills/glab-stacked-diffs/references/workflows.md",
  ).replace(/\s+/g, " ");

  assert.match(
    git,
    /changed HEAD.*never authorizes returning it to draft.*user request.*exact PR\/MR/is,
  );
  for (const text of [entrypoint, portableEntrypoint, stacked, workflows]) {
    assert.match(
      text,
      /once.*marked ready.*(?:return.*exact MR|exact MR.*return).*draft/i,
    );
  }
  assert.match(finish, /current draft or ready state/i);
  assert.match(finish, /exact-user rule.*may reverse that state/i);
  assert.match(
    workflows,
    /already-ready child stays ready but remains blocked from merge/i,
  );
  assert.match(workflows, /never been marked ready remain draft/i);
});

test("GREEN authority: hosted feedback routes through one approval and stop policy", () => {
  const rule = read("rules/git-and-review.md").replace(/\s+/g, " ");
  assert.match(rule, /## Hosted feedback follow-through/);
  assert.match(
    rule,
    /implemented.*rejected with evidence.*acknowledged\/no change.*deferred.*unresolved/i,
  );
  assert.match(
    rule,
    /Do not automatically post replies or resolve discussions/,
  );
  assert.match(rule, /Posting approval does not authorize resolution/);
  assert.match(rule, /60 minutes without meaningful progress/);
  assert.match(rule, /verify.*(?:inactive|disabled)/i);
  for (const path of ["skills/finish/SKILL.md", "skills/review/SKILL.md"]) {
    assert.match(
      read(path),
      /git-and-review\.md#hosted-feedback-follow-through/,
    );
  }
  assert.match(
    read("rules/investigation-and-implementation.md"),
    /monitor stop conditions/,
  );
});

test("RED authority: a replayed heartbeat cannot authorize Ready to Draft", () => {
  const entrypoint = read("AGENTS.md").replace(/\s+/g, " ");
  const portableEntrypoint = read("instructions/AGENTS.md").replace(
    /\s+/g,
    " ",
  );
  const git = read("rules/git-and-review.md").replace(/\s+/g, " ");
  const finish = read("skills/finish/SKILL.md").replace(/\s+/g, " ");

  for (const text of [entrypoint, portableEntrypoint, git]) {
    assert.match(
      text,
      /(?:heartbeat|monitor prompt).*(?:does not|never).*(?:user authorization|authorize).*(?:return|mark).*(?:draft|Draft)/i,
    );
  }
  assert.match(
    git,
    /live.*ready.*(?:must not|never).*(?:--draft|draft mutation)/i,
  );
  assert.match(
    finish,
    /monitor prompts preserve live state.*replayed heartbeats never authorize Ready-to-Draft/i,
  );
});

test("GREEN semantic-delivery: Nitro requests follow every source-head push through the canonical rule", () => {
  const nitroRule = read("rules/fullscript/nitro-review.md");
  const nitroPolicy = read(
    "skills/nitro-review-feedback/scripts/nitro-request-policy.ts",
  );
  const feedbackGate = read(
    "skills/nitro-review-feedback/scripts/nitro-feedback-gate.ts",
  );

  assert.match(nitroRule, /\/request_review @nitro/);
  assert.match(nitroRule, /@nitro review/);
  assert.match(nitroRule, /source-head push/i);
  assert.match(nitroRule, /50 files/i);
  assert.match(nitroPolicy, /expectedNitroRequest/);
  assert.match(feedbackGate, /nitro-request-policy/);
  assert.match(feedbackGate, /requestObservedHeadSha !== gate\.headSha/);
  assert.match(nitroRule, /Target-only movement/i);
});

test("GREEN authority: POCs capture learnings and remain open until explicit user authority", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const docs = read("rules/docs-and-specs.md");

  for (const text of [implementation, docs]) {
    assert.match(text, /POC/i);
    assert.match(text, /remain.*open|leave.*open/is);
    assert.match(text, /read(?:y|iness) to proceed\s+to stack breakdown/i);
  }
  assert.match(implementation, /reconcile.*OpenSpec/is);
});

test("GREEN authority: Nitro readiness rejects missing semantic evidence deterministically", () => {
  const contract = read("skills/review/scripts/review-contract.ts");

  assert.match(contract, /technical_readiness_nitro_semantic_review_missing/);
  assert.match(contract, /technical_readiness_nitro_semantic_review_blocked/);
});

test("RED delivery profiles: urgency cannot silently select Fast", () => {
  const implementation = read("rules/investigation-and-implementation.md");
  const finish = read("skills/finish/SKILL.md");

  assert.match(implementation, /generic urgency/i);
  assert.match(implementation, /does not select it/i);
  assert.doesNotMatch(implementation, /Fast (?:is|as) the default/i);
  assert.doesNotMatch(
    finish,
    /current Execute owner[\s\S]{0,80}current Execute owner/i,
  );
});

test("GREEN delivery profiles: explicit Fast preserves hooks and hosted gates while omitting local Review", () => {
  const implementation = read(
    "rules/investigation-and-implementation.md",
  ).replace(/\s+/g, " ");
  const git = read("rules/git-and-review.md").replace(/\s+/g, " ");
  const execute = read("skills/execute/SKILL.md").replace(/\s+/g, " ");
  const review = read("skills/review/SKILL.md").replace(/\s+/g, " ");
  const finish = read("skills/finish/SKILL.md").replace(/\s+/g, " ");

  assert.match(implementation, /`standard` is the default/i);
  assert.match(implementation, /`fast` is an explicit-only delivery profile/i);
  assert.match(implementation, /active policy selects Nitro/i);
  assert.match(
    implementation,
    /no separate preflight phase, report, checkpoint, or user pause/i,
  );
  assert.match(
    implementation,
    /several independently reviewable delivery units/i,
  );
  assert.match(implementation, /durable cross-component contract/i);
  assert.match(implementation, /migration design/i);
  assert.match(implementation, /required rehearsal/i);
  assert.match(
    implementation,
    /skips the completed-code local Review wave and reviewer subagents/i,
  );
  assert.match(implementation, /creates or updates the Fast MR as Ready/i);
  assert.match(
    implementation,
    /never authorizes merge, deployment, cleanup, force-push/i,
  );
  assert.match(git, /GitLab MR as Ready/i);
  assert.match(execute, /ordinary Execute setup/i);
  assert.match(
    execute,
    /do not dispatch completed-code local Review or reviewer subagents/i,
  );
  assert.match(
    review,
    /does not emit a local technical-readiness checkpoint for Fast/i,
  );
  assert.match(
    finish,
    /request Nitro after initial publication and every repair push/i,
  );
  assert.match(finish, /Missing Nitro evidence blocks Fast completion/i);
  assert.match(
    finish,
    /Return findings and\s+evidence to the current Execute owner/i,
  );
});

test("GREEN canonical-ownership: change-request-create is the only selectable creation owner", () => {
  const config = JSON.parse(read("ax.config.json")) as {
    blocks: { "personal-skills": { skills: Array<{ names: string[] }> } };
    runtime: { retiredSkills: string[] };
  };
  const names = config.blocks["personal-skills"].skills[0].names;

  assert.ok(names.includes("change-request-create"));
  assert.ok(!names.includes("github-pr-create"));
  assert.ok(!names.includes("glab-mr-create"));
  assert.ok(config.runtime.retiredSkills.includes("github-pr-create"));
  assert.ok(config.runtime.retiredSkills.includes("glab-mr-create"));
  assert.equal(
    existsSync(join(root, "skills/github-pr-create/SKILL.md")),
    false,
  );
  assert.equal(existsSync(join(root, "skills/glab-mr-create/SKILL.md")), false);
  assert.ok(
    existsSync(
      join(root, "skills/change-request-create/references/github-provider.md"),
    ),
  );
  assert.ok(
    existsSync(
      join(root, "skills/change-request-create/references/gitlab-provider.md"),
    ),
  );
});
