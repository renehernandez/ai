# Commands and tools

Use the project’s commands and package manager. Prefer simple invocations with
clear errors, not an arbitrary shell restriction. Install declared dependencies
as needed; use the package manager for graph and lockfile changes, and report
packages added or upgraded. Do not hand-edit generated lockfiles.

Prefer authenticated provider CLIs such as `gh`, `glab`, and `wrangler`.
For Linear use a working connected integration, then `linearis` if needed.
After an ambiguous write, read current state instead of repeating it. Never
enter credentials or create auth grants for the user.

Use Markdown content negotiation for public web sources when helpful. Do not
send workspace data or secrets in web searches. Prefer the closest safe tool
when a named tool is unavailable, and report consequential differences.
