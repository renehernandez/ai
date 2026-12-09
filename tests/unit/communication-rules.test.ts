// charter-contracts: complete-explanations
import assert from "node:assert/strict";
import test from "node:test";
import { read } from "../../scripts/charter-validator-reader.ts";

test("the shared writing rules lead with the result and use plain words", () => {
  const agents = read("instructions/AGENTS.md");
  assert.match(agents, /## How to write to the user/u);
  assert.match(agents, /Say the result first\. Then say why\./u);
  assert.match(agents, /rules\/communication\.md/u);

  const communication = read("rules/communication.md");
  assert.match(communication, /Say the result first.*Explain why/u);
  assert.match(communication, /Put one idea in each sentence\. Use bullets/u);
  assert.match(communication, /Use everyday words.*explain it the first time/u);
  assert.match(
    communication,
    /Do not copy wording from tools, prompts, or rules/u,
  );
  assert.match(communication, /Keep the facts and the reason/u);
  assert.match(communication, /\| Dense wording \| Plain wording \|/u);
  for (const wording of [
    "Gate the TypeScript validation lanes on staged paths.",
    "Include configuration/dependency triggers.",
    "Exact-head review is pending.",
    "Use an idempotency key for retries.",
  ]) {
    assert.ok(communication.includes(`| ${wording} |`));
  }
});

test("confidence annotations stay with the conclusion they support", () => {
  const confidence = read("rules/confidence.md");
  assert.match(
    confidence,
    /one annotation.*coherent conclusion or recommendation block/is,
  );
  assert.match(
    confidence,
    /separate annotations.*materially different.*(?:evidence|uncertainty)/is,
  );
  assert.match(confidence, /each candidate root cause.*own conclusion block/is);
  assert.match(confidence, /do not repeat.*after each sentence/i);
  assert.doesNotMatch(
    confidence,
    /Show confidence on every actionable statement/,
  );
  assert.doesNotMatch(confidence, /\b(?:word|sentence|length) limits?\b/i);
});
