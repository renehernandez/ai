# GitHub provider mechanics

Use the destination, verified hook-clean source, target, and finalized title
and body from `change-request-create`. Inspect authentication (`gh auth status`)
and the chosen repo. Find the matching source/head and target with `gh pr list`;
read the current body with `gh pr view` before updating it. A closed or merged
artifact does not authorize a replacement on the same branch.

Push the verified source HEAD to the single selected URL with an ordinary push.
Do not use `--dry-run` as mutation-free proof; `gh` can still push. Name the
verified repository with `--repo` where needed and use the verified owner and
branch for a fork.

For a new PR, use `gh pr create --base <target> --head <source> --title <title>
--body <body>`. Add `--draft` only if explicitly requested. For a reused PR, use
`gh pr edit` with the finalized title/body. Use `gh pr ready` if an accepted
publication needs to make the PR Ready; do not redraft a Ready PR without an
explicit request for it. Never let provider templates or `--fill` replace the
finalized title or body.

Read back the URL, current head, target, draft flag, title, and body. Verify
protected content, links, and checklist state; if they differ unexpectedly, stop
or restore the previous body when safely within scope. Return what is verified,
not just the create/edit command exit code.
