import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { loadReviewCatalog } from "../../skills/herdr-orchestration/scripts/workflow-state.ts";
import {
  finalImplementationReviewerCatalog,
  planningReviewerCatalog,
  reviewerCatalog,
} from "../../skills/review/scripts/review-contract.ts";

function assertCanonicalCatalog(
  catalog: Awaited<ReturnType<typeof loadReviewCatalog>>,
) {
  assert.deepEqual(
    catalog.planning,
    planningReviewerCatalog.map((id) => ({ id, ...reviewerCatalog[id] })),
  );
  assert.deepEqual(
    catalog.implementation,
    finalImplementationReviewerCatalog.map((id) => ({
      id,
      ...reviewerCatalog[id],
    })),
  );
}

test("handoff obtains canonical lens definitions through the Review CLI subprocess", async () => {
  assertCanonicalCatalog(await loadReviewCatalog());
});

test("missing Review skill reports the required CLI dependency clearly", async (context) => {
  const temporary = await mkdtemp(join(tmpdir(), "missing-review-skill-"));
  context.after(() => rm(temporary, { recursive: true }));
  const stateModule = join(temporary, "workflow-state.ts");
  await copyFile(
    new URL(
      "../../skills/herdr-orchestration/scripts/workflow-state.ts",
      import.meta.url,
    ),
    stateModule,
  );
  const isolated = await import(pathToFileURL(stateModule).href);
  await assert.rejects(
    isolated.loadReviewCatalog(),
    /Required Review skill catalog CLI is unavailable or failed/,
  );
});

test("Review catalog retries after a failed load in the same module", async (context) => {
  const temporary = await mkdtemp(join(tmpdir(), "retry-review-skill-"));
  context.after(() => rm(temporary, { recursive: true }));
  const stateDir = join(temporary, "herdr-orchestration", "scripts");
  const stateModule = join(stateDir, "workflow-state.ts");
  await mkdir(stateDir, { recursive: true });
  await copyFile(
    new URL(
      "../../skills/herdr-orchestration/scripts/workflow-state.ts",
      import.meta.url,
    ),
    stateModule,
  );
  const isolated = await import(pathToFileURL(stateModule).href);
  await assert.rejects(
    isolated.loadReviewCatalog(),
    /Required Review skill catalog CLI is unavailable or failed/,
  );
  const cliDir = join(temporary, "review", "scripts");
  await mkdir(cliDir, { recursive: true });
  const realCli = new URL(
    "../../skills/review/scripts/review-catalog.ts",
    import.meta.url,
  );
  await writeFile(
    join(cliDir, "review-catalog.ts"),
    `import ${JSON.stringify(realCli.href)};\n`,
  );
  assertCanonicalCatalog(await isolated.loadReviewCatalog());
});
