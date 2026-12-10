// charter-contracts: change-request-owner
import assert from "node:assert/strict";
import test from "node:test";
import { read } from "../../scripts/charter-validator-reader.ts";

const skill = read("skills/change-request-create/SKILL.md");
const policy = read(
  "skills/change-request-create/references/description-policy.md",
);
const gitlab = read(
  "skills/change-request-create/references/gitlab-provider.md",
);

test("RED change-request-owner: retired provider adapters are not selectable", () => {
  const config = JSON.parse(read("ax.config.json")) as {
    blocks: { "personal-skills": { skills: Array<{ names: string[] }> } };
  };
  const names = config.blocks["personal-skills"].skills[0].names;
  assert.ok(!names.includes("github-pr-create"));
  assert.ok(!names.includes("glab-mr-create"));
});

test("description policy is progressively loaded and reviewer-facing", () => {
  assert.match(skill, /Load \[description policy\]/);
  assert.match(policy, /`## Summary`:[\s\S]*at most\s+three sentences/);
  assert.match(
    policy,
    /`## Review focus`:[\s\S]*at most three concrete points/,
  );
  assert.match(
    policy,
    /`## Implementation details` only for a design decision with trade-offs/,
  );
  assert.match(policy, /`## Tracking` only for an issue\s+relationship/);
  assert.match(policy, /Otherwise, omit the package line/);
  assert.match(
    policy,
    /Never add\s+CI state, merge or rollout steps, approvals, testing or verification notes/,
  );
  assert.doesNotMatch(
    policy,
    /\b(?:What was asked for|Extras the user approved)\b/i,
  );
});

test("GREEN change-request-owner: description acceptance owns structure and meaning", () => {
  assert.match(
    policy,
    /\bA required project template keeps its headings and order/,
  );
  assert.match(policy, /Correct headings alone do not pass/);
  assert.match(policy, /Do not enumerate the changes; the diff shows them/);
  assert.match(skill, /150-word target/);
  assert.match(
    policy,
    /150 words or fewer of agent-written text in\s+managed sections/,
  );
  assert.match(
    policy,
    /Exclude template boilerplate, human-owned content, checklists,\s+and Tracking/,
  );
  assert.match(
    policy,
    /Go over the target only if a reviewer needs the text to judge risk/,
  );
  assert.match(
    policy,
    /read back the hosted title and body and apply the same criteria/,
  );
  assert.match(
    policy,
    /acceptance blocks publication completion and readiness/,
  );
});

test("templates and existing bodies preserve human ownership", () => {
  const template = read("tests/fixtures/change-request/nitro-poc-template.md");
  assert.match(template, /must be filled in by the MR owner/);
  assert.match(
    policy,
    /Never change human-owned\s+content, including manual verification fields/i,
  );
  assert.match(policy, /\.github\/pull_request_template\.md/);
  assert.match(policy, /\.github\/PULL_REQUEST_TEMPLATE\/\*\.md/);
  for (const behavior of [
    /when repairs make the description stale, rewrite its managed text from the\s+final diff/i,
    /Replace, don't append\s+review history/i,
    /otherwise leave the body untouched/i,
  ]) {
    assert.match(policy, behavior);
  }
  assert.doesNotMatch(skill, /rebuild [^.]*on every update/i);
  assert.match(policy, /Update only content bounded by managed markers/);
  assert.match(policy, /change-request-create:start/);
  assert.match(policy, /Ask before replacing ambiguous\s+ownership/);
  assert.match(skill, /Command success without safe\s+readback does not pass/i);
});

test("OpenSpec POC descriptions do not acquire disposal authority", () => {
  assert.match(policy, /Prefix the title with `POC:`/);
  assert.match(policy, /review-only and must\s+close unmerged/i);
  assert.match(policy, /description never\s+authorizes closure/i);
  assert.match(policy, /exact POC-disposal authority/i);
});

test("GitLab Linear relationships are decided before provider mutation", () => {
  const fixture = read(
    "tests/fixtures/change-request/linear-relationship-handoff.md",
  );
  assert.match(policy, /closing[\s\S]*`Closes PAD-123`/i);
  assert.match(policy, /contributing[\s\S]*`Related to PAD-123`/i);
  assert.match(policy, /under `## Tracking`/);
  assert.match(policy, /Block publication for unclear relationships/i);
  assert.match(skill, /explicit no-issue result/i);
  assert.match(gitlab, /Linear relationships are expected/);
  assert.match(gitlab, /Block ambiguous or Markdown-linked issue/);
  assert.match(fixture, /reject before provider mutation/);
  assert.match(fixture, /preserve the section unchanged/);
});

test("change-request-create ships no Codex adapter metadata", () => {
  assert.throws(
    () => read("skills/change-request-create/agents/openai.yaml"),
    /staged repository path is unavailable/u,
  );
});
