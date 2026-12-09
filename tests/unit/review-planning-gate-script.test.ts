import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { main } from "../../skills/review/scripts/validate-planning-review.ts";
import { cliOutput } from "../fixtures/cli.ts";

test("planning gate command rejects a handoff without lifecycle identity", () => {
  const directory = mkdtempSync(join(tmpdir(), "planning-review-gate-"));
  const inputPath = join(directory, "checkpoint.json");
  writeFileSync(
    inputPath,
    JSON.stringify({
      checkpoint: {},
      expected: {
        artifact: ".agents/plans/example.md",
        artifactFingerprint: "sha256:plan-a",
      },
    }),
  );

  try {
    const io = cliOutput();
    assert.equal(main([inputPath], io), 1);
    assert.match(io.result.stderr, /planning_review_lifecycle_unresolved/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
