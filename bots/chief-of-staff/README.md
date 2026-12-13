# Private Chief of Staff in Orca

[SOUL.md](SOUL.md) is the bot's operating instructions. The schedule examples
are paused. Nothing in this checkout creates a bot, connects an account, or
installs an automation. `vp run test` compares the paused examples with the
reference module's schedule rules, checks that `SOUL.md` includes the safety
rules, and exercises the module with synthetic data. The merge fixture gives
Slack and email the same key and checks that both links survive. The bot
matches requests across sources; the fixture does not test that judgment.
The tests do not run the prompt or verify connector access, privacy, or
silence. `briefing.ts` is not loaded by the live bot.

## Later, with separate authorization

1. In Orca, make a dedicated bot named `chief-of-staff`. The owner must accept
   the creation card if using Orca's bot offer flow. Don't attach worktrees or
   reuse Commander. In the bot's own folder (`~/.orca/bots/<name>` on its host),
   install this `SOUL.md` before connecting anything. Start a fresh Home Chat
   so it reads the new instructions.
2. Keep the bot unshared. Allow only the owner to talk to it; don't enable
   outside callers, group rooms, threads, forwarding or handoffs. Get the
   exact open owner Home Chat ID using `orca bot chats --bot chief-of-staff`.
   In the bot folder, the owner creates `chief-of-staff.private.md`. Record the
   bot, host, exact chat ID, date and confirmation of those private settings,
   the allowed read scope for each source, and the verified scheduled slots
   (initially **none**). This is local owner policy, not bot memory or an Orca
   setting. Don't commit it. Invalidate it if the bot, Home Chat, sharing,
   caller permissions, forwarding or automation settings change.
3. The owner alone connects the approved accounts and scopes. Make EKG and
   Linear MCP available to this bot's agent, connect Gmail and Calendar through
   Orca's Google connector, and verify which host/project `glab` may read.
   Prefer read-only grants and leave unused or unapproved sources disconnected.
   Confirm the `orca worktree ps` host scope. Use fixture data first; no account
   should be touched if the privacy check fails.
4. Translate the [morning][morning], [hourly][hourly], and [evening][evening]
   examples into the supported flags below, one per slot. These files are
   reference examples, not import files. Copy `name`, `cron` (the trigger) and
   `prompt` from the chosen example. Run this only later, from the verified
   owner Home Chat or a shell on that host not attached to another chat:

   ```sh
   orca automations create --bot chief-of-staff --name "$NAME" \
     --trigger "$TRIGGER" --prompt "$PROMPT" --runs-in "chat:$OWNER_CHAT_ID" \
     --results-to none --precheck false --missed-run-grace-minutes 1 --disabled
   ```

   Don't use `--timezone`, event rules or one-shot waits. Inspect each saved
   definition with `orca automations show <id>`. It must run in the pinned
   chat, fail if that chat closes, and keep results in the run conversation
   with no copy. `--results-to none` does **not** suppress that conversation's
   transcript, blank replies or notifications. `Run now` bypasses the precheck;
   don't use it to test the clock guard or silence of a scheduled run.

## What to prove before enabling

With separate authorization, use a private fixture-only trial without live
accounts. Only the owner can open the precheck for that trial. Do not enable
normal schedules until live scheduled checks prove both:

- A meaningful update reaches only the pinned owner chat. A closed or
  mismatched route sends nothing anywhere.
- An unchanged hourly run and a 20:00 run after an early recap produce **no
  visible prompt, message, card or notification**. A blank or absent model
  reply alone does not prove silence; inspect Orca's transcript and alerts.

If either check fails or is unverified, leave the schedules paused with
`--precheck false`. Do not substitute a heartbeat or an external post.

Also verify scheduled access and pagination for each approved read path;
memory across fresh runs, including correction and forgetting; missing-source
recovery; and a useful return after multiple scheduled checks. Keep checks
inside the allowed host-local minutes even after a missed run. When approving
a verified slot, replace `false` with a host clock precheck that exits 0 only
on weekdays at that slot's minute. The morning precheck on a POSIX host is:

```sh
case "$(date '+%u:%H:%M')" in [1-5]:07:00) exit 0;; *) exit 1;; esac
```

For hourly, match `[1-5]:0[89]:00|[1-5]:1[0-9]:00`; for evening, match
`[1-5]:20:00`. A check that arrives late is skipped; its unread work is picked
up from the previous good source bounds. Only the owner may approve and enable
verified schedules. Do not add another route to get around a failed check.

[morning]: ../../automations/chief-of-staff-morning/automation.example.toml
[hourly]: ../../automations/chief-of-staff-hourly/automation.example.toml
[evening]: ../../automations/chief-of-staff-evening/automation.example.toml
