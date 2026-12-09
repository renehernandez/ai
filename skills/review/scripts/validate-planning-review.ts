#!/usr/bin/env node
import { readFileSync } from "node:fs";
import type {
  PlanningReviewCheckpoint,
  PlanningReviewExpected,
} from "./review-contract.ts";
import { validatePlanningReviewCheckpoint } from "./review-contract.ts";

type PlanningReviewValidationInput = {
  checkpoint: PlanningReviewCheckpoint;
  expected: PlanningReviewExpected;
};

export function main(
  [inputPath]: string[],
  io: { out: (text: string) => void; err: (text: string) => void } = {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  },
): number {
  if (!inputPath) {
    io.err("usage: validate-planning-review.ts <task-local-checkpoint.json>\n");
    return 2;
  }
  try {
    const input = JSON.parse(
      readFileSync(inputPath, "utf8"),
    ) as PlanningReviewValidationInput;
    validatePlanningReviewCheckpoint(input.checkpoint, input.expected);
    io.out(
      `${JSON.stringify({
        status: "passed",
        artifact: input.checkpoint.artifact,
        artifactFingerprint: input.checkpoint.artifactFingerprint,
      })}\n`,
    );
    return 0;
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
