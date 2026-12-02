# Herdr projects are trusted in Pi

## Objective

Every managed Pi session started in a Herdr project's main checkout, or in
any worktree Herdr makes, starts trusted. Today the person must save Pi trust
by hand (`docs/ax.md` tells them to trust `~/.herdr/worktrees`), so a new
project's spaces start untrusted and lose its skills and settings.

## Accepted decisions

From the person, this session:

1. Projects already in `projects.json` are trusted too, not only new ones.
2. A saved `false` is never overwritten; the person is warned instead.
3. The trusted folders are each project's main checkout plus one worktrees
   root: Herdr's `worktrees.directory` (default `~/.herdr/worktrees`). The
   root covers every Herdr worktree of every project, including projects
   added later. `git worktree list` is not read.
4. The sidebar validates the root at startup, and again whenever it reloads
   its configuration, then trusts it "moving forward". The root is trusted
   even when no project is listed.
5. The trust file is always `~/.pi/agent/trust.json`; a mod cannot read
   `PI_CODING_AGENT_DIR`.

The earlier per-project `<root>/<name>` target, and the note that
same-named projects share it, no longer apply: the root covers all of them.

Settled here from the evidence:

- A folder whose effective decision is already `false` (saved on it or on
  the closest saved ancestor) is refused and warned. Adding a closer `true`
  would quietly reverse the person's "Do not trust", which decision 2 rules
  out. A `false` saved below a target still governs its own subtree.
- The `projects` sidebar owns the trust write, as below.
- Each target is bounded, because a trust entry covers its whole subtree and
  is written without a prompt. The same home bound applies to both kinds of
  target: a folder that is `/`, equals `$HOME`, or is an ancestor of `$HOME`
  is never trusted, since it would trust the whole home tree. Each skipped
  target is warned; the others are still trusted.
- The root need not lie inside `$HOME`. Any root that passes the home bound
  is accepted, so a custom root elsewhere (such as `/Volumes/work/trees`)
  still works. Requiring `$HOME` would break such setups without making the
  common case safer: the home bound already keeps the root from covering the
  home tree, and the setting is the person's own.

## Observable behavior

- Each time the `projects` sidebar loads its configuration (its first load,
  and each `projects.json` change, including both `projects-edit` add paths
  and hand edits), it reads `settings.json`, works out the worktrees root as
  New space does, validates it, and makes sure Pi trusts it. This runs even
  when `projects.json` is missing, empty, or unreadable.
- On that same load, it also makes sure Pi trusts the main checkout of every
  currently listed project whose checkout git has already found (cached from
  an earlier load), so a checkout entry deleted by hand returns on the next
  load even when git is not asked again.
- Whenever the sidebar newly finds a project's main checkout from git, it
  makes sure Pi trusts that checkout.
- A target that fails its bound is skipped, never saved.
- A folder whose closest saved decision is `true` is left alone. Otherwise
  the folder is saved as `true`. Nothing is written when nothing changes, so
  reloads and restarts do not rewrite the file.
- The write keeps every other entry, `null`s included, and writes Pi's own
  format: keys sorted, two-space JSON, trailing newline.
- A project git can't resolve ("No such folder", "Not a git checkout") gets
  no trust. The root is still trusted.
- Warnings, as Herdr notifications, at most once per folder or message while
  the sidebar runs:
  - a refused folder: "Pi trust kept as Do not trust", naming it;
  - a skipped main checkout: "Pi trust skipped", naming the folder and why:
    it is `/`, the home folder, or contains it;
  - a skipped root: "Pi trust skipped", naming `worktrees.directory` and why:
    the setting is invalid (the `worktreeRoot` error), or it is `/`, the home
    folder, or contains it. Main checkouts are still decided as usual;
  - an unknown home folder (`home()` unset or empty): one "Pi trust skipped:
    home folder unknown" warning, and no target, checkout or root, is
    trusted, because the home bound cannot be checked;
  - an invalid `trust.json` (bad JSON, not an object, or a value other than
    `true`, `false` or `null`): "Pi trust not saved", with the reason;
    nothing is written;
  - a `trust.json` with two keys naming one folder (such as `/x/` and `/x`)
    with different decisions: "Pi trust not saved", "trust.json has
    conflicting entries for <folder>."; nothing is written, because Pi takes
    the first in file order and the sorted rewrite could change which one
    decides. Equal duplicates do not block a write;
  - a write still refused after the retries below: "Pi trust not saved".
- Nothing runs under `herdr-app check`.
- Local projects only; nothing runs on other machines.

## Design

- **Owner.** The sidebar's `reload` already runs on its first load and on
  every `projects.json` change, and `resolveRepos` asks git for each
  project's main checkout and caches it per folder. Every add writes
  `projects.json`, which the sidebar watches, so one owner covers both add
  paths, hand edits and the backfill. The `projects-edit` overlays keep no
  trust code.
  - `reload` also reads `${appHome()}/settings.json` with `readTextFile`
    (`null` when absent, as `projects-edit/main.js` reads it) in the same
    task, before the `projects.json` read, and queues the root with the
    cached checkouts, or alone when `projects.json` can't be read, so a read
    error there does not block root trust.
  - After `loadConfig`, `reload` queues the cached `main` of every project
    `resolveProjects` currently lists (each `this.repos[dir].main` that is
    set), before calling `resolveRepos`. `resolveRepos` skips folders whose
    `known.main` is cached, so without this step a cached checkout would
    never be queued again on reload. Projects no longer listed are not
    queued. The 60-second fallback timer's `resolveRepos(cx, true)` does not
    queue cached checkouts; it only retries errors.
  - When a main checkout newly resolves (the `cx.spawn` in `resolveRepos`
    sets `state.main`), it is queued.
  - One drain loop (the `pending` + `refreshing` pattern of `refreshGit`)
    turns everything queued into one `ensureTrust` call and notifies its
    warnings, each once.
  - The watch filter does not change, so an edit to `settings.json` alone is
    picked up at the next reload or sidebar start.
- **Pure helper.** A new `herdr-app/mods/projects/trust.js`, with no `herdr`
  import, so Node runs it, mirroring `projects-edit/edit.js`. It goes in
  neither `model.js` copy because only the sidebar runs it.
  - `planTrust(text, targets)` takes trust text (or `null`) and canonical
    folders. It returns `{ text, added, refused }`, with `text` `null` when
    nothing changes, or `{ text: null, conflict }` when it would write but
    two keys name one folder with different decisions. It throws a readable
    error for an invalid store. The
    nearest-decision walk matches Pi 1.7.0's `findNearestTrustEntry` and the
    launcher's `projectTrusted`.
  - `saveTrust(io, targets)` reads, plans and writes with
    `writeTextFile(path, text, lastRead)`. When the write is refused, it reads
    again and replans, up to 3 attempts, and it never overwrites text it did
    not read. It returns `written`, `unchanged`, `conflict` or `error`, plus
    `refused`.
  - `trustTargets({ checkouts, root, rootError, home })` decides the
    targets. The caller canonicalizes each `checkout`, `root` and `home` with
    `canonical` first. `rootError` is the message when `worktreeRoot` throws,
    with `root` `null`. When `worktreeRoot` returns `''` (a
    `worktrees.directory` of `/`, after its trailing-slash strip), the caller
    passes `root` `''` without canonicalizing. It returns
    `{ folders, skipped }`, where each skipped entry has its `path` (or the
    setting name) and `reason`:
    - when `home` is missing or `''` (the caller passes `home()` unchanged
      and does not canonicalize an empty value), the bound cannot be
      checked, so it fails closed: `folders` is empty and `skipped` holds
      one entry with reason "home folder unknown", whatever the checkouts
      and root are;
    - otherwise one bound check, `homeBound(path, home)`, rejects `''`, `/`,
      `path` equal to `home`, and an ancestor of `home` (`home` starts with
      `path + "/"`), so `/home/me-src` is not an ancestor of `/home/me`;
    - each main checkout failing `homeBound` is skipped;
    - the root is skipped with `rootError` when it is set, and otherwise
      when it fails `homeBound` (covering a root that is `/` or resolves to
      it through a symlink).
    Comparison uses the `/`-separated paths `canonical` returns.
    `ensureTrust` calls `trustTargets`, warns each `skipped` entry, and
    passes only `folders` to `saveTrust`. Keeping
    the bound in the pure helper follows the `planTrust` precedent: the
    decision is Node-testable and the caller only does I/O.
  - `canonical(io, path)` gives the folder `realpathSync` will give once the
    folder exists. It runs `pwd -P` in the folder. When the folder doesn't
    exist yet, it runs `pwd -P` in the nearest existing ancestor and appends
    the rest, so a symlinked root such as `/tmp` or a linked
    `~/.herdr/worktrees` matches the launcher's key. Nothing is created. When
    no ancestor answers, it keeps the expanded path, as Pi's
    `canonicalizePath` does.
  - `ensureTrust({ exec, read, write, home, settings, checkouts })` is the
    orchestration, with Herdr's I/O injected: it canonicalizes home and the
    checkouts, parses the root with `worktreeRoot` from `model.js`, calls
    `trustTargets` and `saveTrust`, and returns
    `{ warnings: [{ title, body, level }] }`. The sidebar keeps only the
    queue and the once-per-message `notify`.
- **Shared root.** The sidebar now needs `worktreeRoot` to find the root, so
  it moves from `projects-edit/edit.js` into `model.js`, with identical
  changes to both copies. `edit.js` imports it from there. That keeps one
  owner of Herdr's worktree-folder rule for New space and for trust.
  `worktreeRoot`'s behavior does not change; the `/` and home bounds live in
  `trustTargets`, where targets are decided.

## Files

1. `herdr-app/mods/projects/trust.js` (new)
2. `herdr-app/mods/projects/main.js`: settings read, queue, drain, warnings,
   header comment
3. `herdr-app/mods/projects/model.js` and
4. `herdr-app/mods/projects-edit/model.js`: `worktreeRoot`, byte-identical
5. `herdr-app/mods/projects-edit/edit.js`: imports `worktreeRoot`
6. `docs/ax.md`: trust paragraph
7. `tests/unit/herdr-projects-trust.test.ts` (new)
8. `tests/unit/herdr-projects-edit.test.ts`: `worktreeRoot` import source
9. `tests/unit/herdr-projects-load.test.ts`
10. `tests/unit/json-config-sync.test.ts`: shipped file list gains `trust.js`
11. this plan

## Acceptance and proof

Before merge, automated only:

- Trust unit tests (Node, `herdr-projects-trust.test.ts`):
  - an empty or absent store gains a checkout and the root, sorted, in Pi's
    format;
  - an exact or ancestor `true` writes nothing;
  - an exact or ancestor `false` is refused, and the other target is still
    added;
  - a descendant `false` is kept;
  - unknown keys and `null`s survive;
  - each invalid shape throws and writes nothing;
  - a stale write replans from the new text, and the third refusal reports
    `conflict`;
  - `trustTargets` skips, with a reason, and keeps the other targets:
    - a main checkout that is `/`, that equals `home`, and that is an
      ancestor of `home`, one case each;
    - a root of `''`, a canonical root of `/`, a root equal to `home`, a
      root that is an ancestor of `home`, and a `rootError`, one case each,
      with the main checkout still trusted;
    - a sibling such as `/home/me-src` beside `home` `/home/me`, as a
      checkout and as a root, is not treated as an ancestor and is trusted;
    - a root outside `home` (such as `/srv/trees`) is trusted;
    - a root with no checkouts is trusted alone;
    - a `home` of `undefined` and of `''`, each with a valid checkout and
      root, returns no `folders` and exactly one skipped entry with reason
      "home folder unknown";
  - `canonical` resolves a symlinked existing folder, resolves a missing
    folder through its nearest existing ancestor, and falls back when nothing
    answers, all with a fake `exec`;
  - keys naming one folder with different decisions block every write and
    report; equal duplicates still allow a write that keeps the decision;
  - `ensureTrust`, with fake I/O, warns a saved `false`, a skipped `$HOME`
    checkout, a skipped `worktrees.directory` of `~` or unreadable settings,
    an unknown home, an invalid store, a conflicting store and a store that
    kept changing, with the titles and bodies the sidebar notifies.
- `worktreeRoot`'s existing cases pass from `model.js`. The byte-identity
  assertion in `json-config-sync.test.ts` and its shipped-file list pass.
- Headless load test, with the sidebar's stub `exec` answering `pwd -P` (one
  folder through a symlink):
  - the first mount writes `~/.pi/agent/trust.json` with `~/src/ai` and
    `~/.herdr/worktrees` and nothing for `~/src/gone`;
  - with no `projects.json`, the first mount writes only
    `~/.herdr/worktrees`;
  - a second mount writes nothing;
  - a project added to `projects.json` is trusted on reload;
  - cached-checkout reload: after mount, delete `~/src/ai`'s entry from
    `trust.json` and save `false` for the root by hand, then rewrite
    `projects.json` with the same project list so the reload asks git
    nothing new (the stub `exec` records no new `git` call). The `~/src/ai`
    entry is restored, the root's `false` is kept with one "Pi trust kept as
    Do not trust" warning, and one more identical reload writes nothing;
  - a reload trusts the root a changed `settings.json` names;
  - `checking()` mode writes nothing.
  `notify`, `readTextFile` and `writeTextFile` are already on the reviewed
  API list.
- `docs/ax.md` replaces "trust the parent folder of your worktrees" with:
  Herdr project main checkouts and the worktrees root (`worktrees.directory`,
  default `~/.herdr/worktrees`) are trusted automatically when the projects
  sidebar starts or reloads, so every Herdr worktree is covered; a saved
  "Do not trust" stays and is warned about; a folder that is `/`, the home
  folder, or above it is skipped with a warning, whether a main checkout or
  the root; trusting the root trusts anything placed under it; the file is
  always `~/.pi/agent/trust.json` even when `PI_CODING_AGENT_DIR` points
  elsewhere; and folders outside Herdr projects and the root are trusted by
  hand with `/trust`.
- Native pre-commit hooks: lint, format, typecheck and the full unit suite.

Not provable by agents (`herdr-app check` is denied to managed roles): the
real mod loader and real `pwd`/`readTextFile`/`writeTextFile` behavior. After
merge and live `pnpm ax sync`, the person opens Herdr and confirms that
`trust.json` gains the project entries and the worktrees root, and that a
new space in a project starts without Pi's untrusted-project notice.

## Delivery boundary and risk

One atomic change on branch `keen-lemur` from `main` (`5e7c742`), with one
PR/MR to `main` on the selected profile's `origin`. Finish resolves the
required gates. Forecast: 11 files and 560–1,400 changed lines;
dropping the name and strict-descendant guards removes more than the root
validation and no-project trust add, and the cached-checkout queue, the
unknown-home bound and their tests add about 40–60. That is within the 15-file /
1,500-line target. The helper, its one caller, the shared-root move and the
docs are one behavior; split, either half would ship unused code or docs
describing missing behavior. This plan grants no merge authority.

Risks:

- Pi writes `trust.json` under a lock the mod cannot take, and Pi's own write
  does not compare first. A mod write landing between Pi's read and Pi's
  write is lost. The entries return the next time the sidebar loads.
- Trust is granted without a prompt, so any repo added as a project (or hand
  listed) gets its project skills, settings and package installs. That is
  the person's decision 1. Saving "Do not trust" with `/trust` is the opt-out
  that sticks.
- Trusting the root trusts any folder placed there, including folders Herdr
  did not make (a hand clone, an extracted archive). That is the person's
  decision 3 and matches the manual advice it replaces. A `false` saved on a
  folder inside the root still governs that folder.
- Bounded scope: no entry is wider than one project's checkout or the
  worktrees root, and `/`, `$HOME` and its ancestors are never trusted as
  either. A project whose checkout is `$HOME` loses automatic checkout trust
  and must be trusted by hand, with a warning.
- The root may lie outside `$HOME` by design. A `worktrees.directory` that is
  `/`, `~`, or above home gets no automatic trust and one warning; New space
  still uses that root unchanged. Any other setting is trusted as the person
  chose it, so a root such as `~/Library` would be trusted whole.
- Re-adding: every load re-queues the root and the cached main checkouts of
  all listed projects, so a trust entry deleted by hand returns on the next
  load while the project stays listed, and the root entry returns whenever
  the sidebar loads.
- An unknown home folder disables all automatic trust, with one warning,
  rather than trusting without the home bound. Saving "Do not trust" is the durable opt-out.
- A changed `worktrees.directory` is trusted on the next reload or sidebar
  start, not live; the old root's entry stays until removed by hand.
- Adds made with the sidebar hidden (another layout) are trusted when it next
  loads.
- A non-default `PI_CODING_AGENT_DIR` gets no automatic trust (decision 5).

Rollback: revert the PR/MR and sync. Saved `trust.json` entries stay until
the person removes them.
