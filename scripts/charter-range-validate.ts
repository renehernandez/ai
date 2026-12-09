#!/usr/bin/env tsx
import { resolve } from "node:path";

import { validateCharterRepository } from "./charter-validate.ts";

const [targetBase, sourceHead] = process.argv.slice(2);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
if (!oid.test(targetBase ?? "") || !oid.test(sourceHead ?? "")) {
  process.stderr.write(
    "Usage: charter-range-validate.ts <target-base-sha> <source-head-sha>\n",
  );
  process.exit(1);
}
const errors = validateCharterRepository(resolve(process.cwd()), sourceHead);
if (errors.length > 0) {
  for (const error of errors) {
    process.stderr.write(`${error}\n`);
  }
  process.exit(1);
}
process.stdout.write(
  `Charter validation passed for ${targetBase}..${sourceHead}.\n`,
);
