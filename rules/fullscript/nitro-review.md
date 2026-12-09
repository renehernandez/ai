# Fullscript Nitro review

Use only when the active Fullscript GitLab policy selects Nitro. Wait until the
latest diff version shows the exact published source head; then request Nitro
in one new top-level note after initial publication and each repair push. After
checking existing notes, use the installed Finish skill’s `scripts/hosted-probe.ts`
with `--request-nitro`, exact `--artifact-url` and `--head`, `--reviewer nitro`,
`--bot-login nitro`, `--ci-policy <required|none>` and `--policy-evidence`.
Pass `--draft` only for an explicitly requested Draft. This reuses the Nitro
request policy and waits for the expected diff version. An uncertain request
needs inspection, not a second post. Target-only movement is not a new push.

Up to 50 changed files use `/request_review @nitro`. Beyond 50, the request
policy supports `@nitro review` only for its eligible artifact types. Never
misclassify a replacement as removal-only. If the policy refuses a coherent
oversized change, explain in its description why it exceeds the Nitro limit
and cannot safely be split; report Nitro as unavailable, not passed. Treat
`1000+` as above the threshold, not as an exact count.

Read the complete exact-head response and all unresolved Nitro discussions.
The receipt proves collection, not agreement with the code. Preserve applicable
older findings; don't infer a pass from a reassuring first line or stale reply.
For no-CI projects, require verified policy evidence; a missing pipeline is not
proof. Request again after each repair push. After two repair pushes, report
any open findings for human follow-up and stop unless asked to continue.
