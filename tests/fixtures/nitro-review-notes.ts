// MR !299: the request, size warning, and finished review were read from GitLab.
// The transient bodies were edited in place; these are trimmed from Nitro's
// deployment-note and progress-note renderers at the version used on the MR.
export const nitroNotes = {
  request: "requested review from @nitro",
  preparing: `<!-- HEADER -->
⏳ Nitro is preparing to review this merge request...
<!-- END HEADER -->

<!-- BODY -->
I've been assigned as a reviewer and will analyze the changes. It may take a few minutes for me to prepare my environment and complete the review. You'll get a notification when it's complete.
<!-- END BODY -->`,
  sizeWarning: `:warning: Excluding lockfiles and generated files, this MR changes more than the 50 files or 5,000 lines Nitro reviews reliably, so review quality may be lower than normal. Consider breaking this into smaller MRs if possible for a more consistent review.

<!-- nitro-mr-size-warning -->`,
  inProgress: `## Review

<img src="https://git.fullscript.io/ai/nitro/-/raw/main/assets/progress/nitro-progress.gif" width="14px" height="14px" style="vertical-align: middle; margin-left: 4px;" /> Processing...`,
  todoCompleted: `## Review

✅ Completed: Check prior Nitro blockers against current head`,
  finalizing: `## Review

✅ Nitro has finished its work and is preparing a final response`,

  finished: `## Review

GitLab provided an incomplete diff for the captured commits. Nitro reviewed the same commits with local Git, so these findings are shown in this summary instead of inline. These findings apply to the reviewed commit shown in Run details.

I found two blockers, both inline.

**[blocker]** This fixes the size warning, but it breaks detection of Nitro's real "preparing" note, which was caught before. Nitro's actual progress note (the one on this MR) starts with \`<!-- HEADER -->\\n⏳ Nitro is preparing to review…\`.`,
};
