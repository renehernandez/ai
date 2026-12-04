// charter-contracts: openspec-lifecycle-overlay
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  archiveTransformViolations,
  lifecycleOverlayValid,
  normalizeLifecycleOverlay,
} from "../../scripts/ax/openspec-sync.ts";

// Verbatim output of `openspec init . --tools pi --profile custom` (1.15.0).
function upstreamFixtures(workflow: string, skill: string) {
  return [
    [skill, "skill"],
    [`${workflow}.md`, "prompt"],
  ].map(
    ([asset, form]) =>
      [
        asset,
        readFileSync(
          new URL(
            `../fixtures/openspec-1.15.0/${workflow}-${form}.txt`,
            import.meta.url,
          ),
          "utf-8",
        ),
      ] as const,
  );
}

const archiveFixtures = upstreamFixtures("archive", "openspec-archive-change");
const exploreFixtures = upstreamFixtures("explore", "openspec-explore");

const archiveBypass =
  /Proceed if user confirms|confirm they want to proceed|confirmation to continue|Archive without syncing|"Cancel".*(?:proceed|"Cancel")|""Cancel""|Don't block archive on warnings|Output On Success With Warnings|(?:Archive Complete|archived) with (?:warnings|\d+ incomplete)|sync (?:was )?skipped/i;

test("RED openspec-lifecycle-overlay: removes upstream Explore setup and write offers", () => {
  const upstream = exploreFixtures[1][1];
  const writeOffer = /`openspec init`|Capture it in design\.md\?/;
  assert.match(upstream, writeOffer);
  const normalizedExplore = normalizeLifecycleOverlay(upstream, "explore.md");
  assert.doesNotMatch(normalizedExplore, writeOffer);
});

test("archive blocks incomplete work, unsafe sync, and generator wording drift", () => {
  for (const [asset, upstream] of archiveFixtures) {
    assert.match(upstream, archiveBypass);
    const normalized = normalizeLifecycleOverlay(upstream, asset);
    assert.doesNotMatch(normalized, archiveBypass);
    assert.deepEqual(
      normalized.match(
        / {3}- Display warning [^\n]+\n {3}- STOP; incomplete work blocks archival\n/g,
      )?.length,
      2,
    );
    assert.equal(
      normalized.match(/STOP; incomplete work blocks archival/g)?.length,
      2,
    );
    assert.match(normalized, /"Cancel" — stop, do not archive/);
    assert.match(
      normalized,
      /If any capability is sync-blocked: explain why and offer only "Cancel"/,
    );
    assert.match(
      normalized,
      /Do not archive unless required delta specs are synchronized\./,
    );
    assert.match(
      normalized,
      /If the sync failed, or any capability does not match, report what differs and stop — do not archive/,
    );
    assert.throws(
      () =>
        normalizeLifecycleOverlay(
          upstream.replace(
            "Proceed if user confirms",
            "Continue after approval",
          ),
          asset,
        ),
      /openspec_overlay_drift:.*incomplete-work override/,
    );
  }
});

test("GREEN openspec-lifecycle-overlay: validates the restored workspace archive stop", () => {
  const archiveCommand = normalizeLifecycleOverlay(
    archiveFixtures[1][1],
    "archive.md",
  );
  const valid = lifecycleOverlayValid(archiveCommand, "archive.md");
  assert.equal(valid, true);
});

test("archive normalization is idempotent and its validator rejects bypasses", () => {
  for (const [asset, upstream] of archiveFixtures) {
    const normalized = normalizeLifecycleOverlay(upstream, asset);
    assert.equal(lifecycleOverlayValid(normalized, asset), true);
    assert.equal(normalizeLifecycleOverlay(normalized, asset), normalized);
    assert.deepEqual(archiveTransformViolations(normalized), []);
    assert.equal(
      normalizeLifecycleOverlay(upstream, "openspec-bulk-archive-change"),
      upstream,
    );
    for (const bypass of [
      "Archive without syncing",
      '   - "Cancel" or "Archive now" — proceed to archive',
      "   - Ask the user to confirm they want to proceed",
      "## Archive Complete (with warnings)",
    ]) {
      assert.equal(
        lifecycleOverlayValid(`${normalized}\n${bypass}\n`, asset),
        false,
      );
    }
  }
});

const exploreWritePassages = [
  "You MAY create or update OpenSpec change artifacts",
  "`new change`, `status`",
  "set this project up (`openspec init`)",
  "Keep file-write confirmation separate from discovery questions",
  "Transition seamlessly into the requested capture",
  "Offer to capture when decisions are made",
  "Capture it in design.md?",
  "Result in artifact updates",
  "within the confirmed scope is fine",
  "Before the first write-capable action",
  "Don't manually scaffold changes",
];

test("Explore validation rejects verbatim write guidance that survives normalization", () => {
  for (const [asset, upstream] of exploreFixtures) {
    const normalized = normalizeLifecycleOverlay(upstream, asset);
    for (const passage of exploreWritePassages) {
      const line = upstream.split("\n").find((line) => line.includes(passage));
      assert.ok(line, `${asset}: upstream fixture must contain ${passage}`);
      assert.equal(
        lifecycleOverlayValid(`${normalized}\n${line}\n`, asset),
        false,
        `${asset}: accepted residual write guidance: ${passage}`,
      );
    }
  }
});

test("Pi Explore skill and prompt stay read-only after confirmation", () => {
  for (const [asset, upstream] of exploreFixtures) {
    const normalized = normalizeLifecycleOverlay(upstream, asset);
    assert.equal(lifecycleOverlayValid(normalized, asset), true);
    assert.match(
      normalized,
      /OpenSpec artifacts require Plan authority; remain read-only in this adapter\./,
    );
    assert.match(
      normalized,
      /must not create or update OpenSpec artifacts, repository files, trackers, or providers\. Return evidence and route any durable artifact to Plan\./,
    );
    for (const passage of exploreWritePassages) {
      assert.ok(!normalized.includes(passage), `${asset}: retained ${passage}`);
    }
    assert.equal(normalizeLifecycleOverlay(normalized, asset), normalized);
  }
});

function assertWorkspaceStop(asset: string, upstream: string, guard: RegExp) {
  const normalized = normalizeLifecycleOverlay(upstream, asset);
  assert.match(normalized, guard, asset);
  assert.equal(lifecycleOverlayValid(normalized, asset), true, asset);
  assert.equal(normalizeLifecycleOverlay(normalized, asset), normalized);
  assert.equal(
    lifecycleOverlayValid(normalized.replace(guard, ""), asset),
    false,
    asset,
  );
}

test("Apply skill and prompt block workspace writes before handling apply state", () => {
  const upstream =
    "   **Handle states:**\n   - Otherwise: proceed to implementation\n";
  for (const asset of ["openspec-apply-change", "apply.md"]) {
    assertWorkspaceStop(
      asset,
      upstream,
      /[^\n]*actionContext\.mode: "workspace-planning"[^\n]*`allowedEditRoots` is empty[^\n]*STOP before editing files\./,
    );
  }
});

test("Archive skill and prompt block workspace moves before completion checks", () => {
  for (const [asset, upstream] of archiveFixtures) {
    assertWorkspaceStop(
      asset,
      upstream,
      /[^\n]*actionContext\.mode: "workspace-planning"[^\n]*STOP\. Do not move workspace changes into repo-local archives or edit linked repos\./,
    );
  }
});
