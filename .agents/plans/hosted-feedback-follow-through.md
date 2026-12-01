# Reviewer-visible automated feedback follow-through

Complete relevant automated feedback work before proposing replies, while
leaving posting and discussion resolution under user control. Stop recurring
monitoring when its work is done or has made no progress for 60 minutes.

## Approach and ownership

Extend the existing Git and review rule as the canonical owner of hosted
feedback dispositions, reply authorization, discussion resolution, and monitor
termination. Finish, Review, and Nitro consume that contract. Preserve Review's
read-only boundary and Nitro's existing request and evidence ownership.

Repository precedent separates provider message approval from technical review
and keeps semantic evidence task-local. It lacks a required connection between
that evidence and visible discussion closure. Provider adapters are read-only;
there is no common mutation entrypoint that could enforce a cross-tool guard.
Use policy and focused semantic pressure tests rather than a second provider
state system or an unconnected tool guard.

## Observable contract

- Read complete configured automated feedback, including nonblocking advice.
  Distinguish implemented, rejected with evidence, acknowledged/no change,
  deferred, and unresolved outcomes. Evaluate the underlying concern separately
  from a proposed implementation.
- Complete relevant repairs and wait for all configured automation results on
  the current head before presenting one proposed reply list. Each entry names
  its destination, disposition, evidence, and exact response. Blocked work is
  reported honestly rather than called complete.
- Never post or resolve automatically. Posting requires approval of exact
  destination-bound replies; resolution requires explicit authority for the
  named threads and a visible explanation verified before resolution. Private
  evidence alone cannot justify closing a disputed thread.
- Report technical findings, automation completion, and open discussions
  awaiting replies or resolution separately.
- Disable the task's recurring monitor at completion or an approval-only stop.
  Disable it after 60 minutes without relevant progress, preserving pending or
  unknown work and a resume action. Polling and retries are not progress. This
  stops the monitor, not CI or Nitro jobs, and grants no publication or merge
  authority.

## Delivery and proof

One atomic plan and implementation in one Standard draft MR. Use clean-context
RED/GREEN scenarios for rejection, acknowledgment, unresolved concerns,
reply-only approval, completed automation, stalled automation, and resumed
monitoring. Structural validation proves policy routing; model evaluation
proves the semantic decision. Native hooks and current-head hosted review
complete delivery evidence.

MR !1332 is read-only evidence. Do not change Nitro, the live installed runtime,
dependencies, credentials, or existing unrelated automations. No merge,
deployment, cleanup, or history rewrite is authorized.
