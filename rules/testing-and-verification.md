# Testing And Verification Rules

These rules cover test selection, regression coverage, and verification wording
across local work, hosted review feedback, CI failures, and browser checks.

## Test worthiness

Add or materially change a test only when it proves observable behavior or an
executable contract: inputs and outputs, state transitions, security boundaries,
integration behavior, or a stable public artifact. A useful diagnostic is
whether the test survives a behavior-preserving refactor. Omit tests that merely
duplicate or mirror implementation text, generated output, internal call order,
or configuration bytes.

The diagnostic is not a blanket ban on snapshots, string assertions, source
reads, SQL assertions, or configuration tests. Those techniques are appropriate
when the bytes are themselves a public or published contract, or when the
changed product is a generator, parser, validator, migration, policy, or
security invariant whose semantics the test exercises independently.

Local CI parsing, linting, rendering, and validation can prove configuration
structure. It does not prove that the hosted pipeline schedules jobs, starts
services, transfers artifacts, propagates credentials, enforces dependencies,
or deploys successfully. Require those claims from the pipeline that executes
the configuration. Do not add a repository test that restates CI YAML as a
substitute for hosted pipeline evidence.

## Fastest Durable Regression

When a bug fix, review comment, CI failure, or browser check reveals missing
coverage, add the fastest durable regression that can prove the behavior
reliably.

Prefer the lowest practical layer:

1. Pure unit test.
2. Domain, repository, or policy test.
3. Server-function, API route, or worker-runtime route test.
4. Component test.
5. Local integration test.
6. Local browser E2E test.
7. Deployed-preview browser E2E test.

Use browser E2E for integrated workflow proof. Do not make browser E2E the
default home for edge cases that a lower layer can catch more directly.

When a lower layer is skipped, state why. If a local layer cannot run because
the required infrastructure is unavailable, such as a missing `DATABASE_URL`,
add the regression when CI can run it and report the local skip explicitly.

## Verification Reporting

Name the exact verification layer that ran. Prefer terms such as unit test,
component test, worker-runtime route test, database integration test, local
browser E2E, deployed-preview E2E, console check, route check, or deployment
verification.

Do not use vague shortcut labels for verification. Report skipped layers,
external blockers, and CI-only coverage as verification gaps.

Exercise central decision boundaries directly or in a fidelity-equivalent
environment. A mock that bypasses the decision is not proof. For prompts,
prefer on-demand behavior evals over assertions about exact wording.

## Progressive Verification

Before implementation writes, resolve the documented setup, actual runtime and
package-manager versions, required commands, task-specific credentials, and one
small representative command. Stop on an environment blocker before producing
a substantial diff.

Escalate proof with target maturity:

1. During implementation, run affected unit, type, lint, schema, or equivalent
   narrow verification.
2. At first objective proof, run the targeted real-entrypoint integration,
   route, browser, or equivalent proof.
3. Commit the stable head through the native pre-commit hook, which owns the
   full repository-required suite. Local Review and review subagents consume
   that hook evidence instead of rerunning the suite.
4. When a final failure may predate the branch, reproduce it against the target
   base before attributing it to the change.
