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

Use `/request_review @nitro` for every effective diff. Large diffs can reduce
review quality, but size alone never blocks the request or changes its form.

Read the complete exact-head response and all unresolved Nitro discussions.
The receipt proves collection, not agreement with the code. Preserve applicable
older findings; don't infer a pass from a reassuring first line or stale reply.
For no-CI projects, require verified policy evidence; a missing pipeline is not
proof. In managed delivery, the implementer requests Nitro on every pushed
head and the coordinator follows it automatically. Follow the second repair
to its result or deadline before reporting and stopping.
