# GitLab provider mechanics

Use the destination, verified hook-clean source, target, and finalized title and
body from `change-request-create`. Confirm the specific host (`glab auth status`)
and project. Inspect `glab mr list --source-branch <source>` and the selected
artifact's target and state before pushing. Reuse the matching open MR; a closed
or merged artifact alone does not authorize a new MR on the same branch.

Push the verified head to the single selected URL with an ordinary push. Use
`glab mr create --target-branch <target> --source-branch <source> --title <title>
--description <body>` when no open MR exists, or update the open MR with `glab mr
update`. Honor project conventions for labels and merge options. Add `--draft`
only when explicitly requested; make the MR Ready for ordinary publication.
Never redraft a Ready MR without explicit authority for that artifact. Do not
let `--fill` overwrite the finalized title or body.

When relevant Linear relationships are expected, consume the exact `## Tracking`
statements chosen by `change-request-create`: `Closes PAD-123` for closing and
`Related to PAD-123` for contributing. Block ambiguous or Markdown-linked issue
keys. No issue expectation adds no statement and preserves manual Tracking.

Read back the MR URL, source head, target, draft flag, title and body. Verify
protected sections, links, checklist state, and expected Linear statements.
On an unexpected change restore the old body only if safe, otherwise report
what is unverified. After publication, request the configured reviewer through
its policy. For GitLab slash-command reviewers use a new top-level note, not
`--reviewer` at creation or a thread reply.
