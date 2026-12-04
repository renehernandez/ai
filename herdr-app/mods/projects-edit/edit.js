// The sidebar popups' writes, the save path and a project's new worktree,
// with no `herdr` import so the repository's unit tests run them under Node.

import {
  addProject,
  CHANGED,
  moveProject,
  parseConfig,
  removeProject,
  serialize,
  worktreeRoot,
} from "./model.js";

// Marks a popup row's click handler as a write: it runs with the click and
// closes the popup itself once written. Other actions close it first.
export const writeAction = (handler) =>
  Object.assign(handler, { writes: true });

// A popup row's click.
export function clickItem(action, e, cx, { enabled, busy, close }) {
  if (!enabled || busy) return;
  if (action.writes) return action(e, cx);
  close();
  action();
}

// The project menu's row ids, in order, for the project at `at` of `count`:
// only the moves that apply.
export function projectMenuRows(at, count) {
  return [
    "space",
    ...(at > 0 ? ["up"] : []),
    ...(at < count - 1 ? ["down"] : []),
    "new",
    "remove",
  ];
}

// A sidebar popup's writes by row id. write(change) makes the row's click
// handler for an edit of projects.json; home expands "~".
export function menuWrites(p, home, write) {
  const w = (change) => writeAction(write(change));
  switch (p.menu) {
    case "project":
      return {
        up: w((doc) => moveProject(doc, p.project, -1, p.path)),
        down: w((doc) => moveProject(doc, p.project, 1, p.path)),
        remove: w((doc) => removeProject(doc, p.project, p.path)),
      };
    case "other":
      return p.path
        ? { "new-project": w((doc) => addProject(doc, p.path, home)) }
        : {};
    default:
      return {};
  }
}

// Reads projects.json, applies change(doc) and writes it only over the text
// it read. io: { read(), write(text, expected) }.
// Resolves { status: "written" }, { status: "conflict" } when projects.json
// changed meanwhile (nothing is overwritten), or { status: "error", message }.
export async function saveConfig(io, change) {
  const failed = (e) => ({ status: "error", message: String(e?.message ?? e) });
  let text, next;
  try {
    text = (await io.read()) ?? null;
    next = serialize(change(parseConfig(text)));
  } catch (e) {
    return e?.code === CHANGED ? { status: "conflict" } : failed(e);
  }
  try {
    await io.write(next, text);
    return { status: "written" };
  } catch (e) {
    // writeTextFile rejects a stale snapshot without a code: look again.
    let now;
    try {
      now = (await io.read()) ?? null;
    } catch {
      return failed(e);
    }
    return now !== text ? { status: "conflict" } : failed(e);
  }
}

const ADJECTIVES =
  "amber bold brave brisk calm clever crisp daring eager fond gentle glad golden happy hardy jolly keen kind lively lucky merry mighty nimble noble plucky proud quick quiet rapid shy sly steady sunny swift tidy witty".split(
    " ",
  );
const ANIMALS =
  "badger beaver bison crane cricket dingo dolphin eagle falcon ferret finch fox gecko heron ibis koala lemur lynx magpie marmot moose newt otter owl panda puffin quail raven robin seal sparrow stoat swan tapir toad walrus wombat yak".split(
    " ",
  );
const pick = (words, random) => words[Math.floor(random() * words.length)];
// Fetch and worktree add may take Herdr's longest exec: 10 minutes.
const LONG = 600_000;

// A random adjective-animal branch name, such as brave-otter.
export const branchName = (random = Math.random) =>
  `${pick(ADJECTIVES, random)}-${pick(ANIMALS, random)}`;

// A new worktree of the repo whose main checkout is dir (named name), on a
// free random branch cut from the freshly fetched origin default branch.
// io: { exec, settings() (settings.json text or null), home, random?,
// step?(text, cancellable), cancelled?() }. A step is cancellable until the
// add starts: stopping later would leave a worktree with no space. A run
// cancelled meanwhile stops before the add.
// Resolves { branch, path }. A step before the add that fails throws with
// git's error and has created nothing.
// An exec result may carry `failure`: the process did not exit normally (a
// timeout, signal or spawn error). Herdr's exec never sets it. Before the add,
// such a call throws with `operational: true` instead of reading as absent; a
// failed add throws with the `attempted` { branch, path }, and an add that did
// not complete also with `operational: true` and its `failure`. A result with
// `notStarted` (Herdr's exec never sets it) means the add never ran: it throws
// like a probe failure, with `notStarted` and no `attempted`.
export async function newWorktree(io, dir, name) {
  const stopped = (words, failure) => {
    const error = new Error(`${words.join(" ")} did not complete: ${failure}`);
    return Object.assign(error, { operational: true });
  };
  const run = async (cmd, args, opts) => {
    const r = await io.exec(cmd, args, opts);
    if (r.failure) throw stopped([cmd, ...args], r.failure);
    return r;
  };
  const result = (r) => ({
    ok: r.code === 0,
    out: (r.stdout ?? "").trim(),
    err: (r.stderr || r.stdout || "").trim(),
    failure: r.failure,
  });
  const git = async (args, timeout) =>
    result(
      await run("git", args, { cwd: dir, ...(timeout ? { timeout } : {}) }),
    );
  const has = async (ref) =>
    (await git(["rev-parse", "--verify", "--quiet", ref])).ok;
  const root = worktreeRoot(await io.settings(), io.home);
  io.step?.("Fetching origin…", true);
  const fetched = await git(["fetch", "origin"], LONG);
  if (!fetched.ok) throw new Error(fetched.err || "git fetch origin failed.");
  const head = await git([
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  ]);
  let base = null;
  for (const b of [
    ...(head.ok ? [head.out.replace(/^origin\//, "")] : []),
    "main",
    "master",
  ])
    if (await has(`refs/remotes/origin/${b}`)) {
      base = b;
      break;
    }
  if (!base)
    throw new Error("origin has no default branch (HEAD, main or master).");
  let branch = null;
  let path;
  for (let tries = 0; tries < 20 && !branch; tries++) {
    const b = branchName(io.random);
    path = `${root}/${name}/${b}`;
    if (
      (await has(`refs/heads/${b}`)) ||
      (await has(`refs/remotes/origin/${b}`)) ||
      (await run("test", ["-e", path])).code === 0
    )
      continue;
    branch = b;
  }
  if (!branch) throw new Error("No free branch name found. Try again.");
  if (io.cancelled?.()) throw new Error("Cancelled.");
  io.step?.(`Adding ${branch} from origin/${base}…`, false);
  const addArgs = [
    "worktree",
    "add",
    "--no-track",
    "-b",
    branch,
    path,
    `origin/${base}`,
  ];
  const raw = await io.exec("git", addArgs, { cwd: dir, timeout: LONG });
  if (raw.notStarted)
    throw Object.assign(stopped(["git", ...addArgs], raw.failure), {
      notStarted: true,
    });
  const added = result(raw);
  if (!added.ok || added.failure)
    throw Object.assign(new Error(added.err || "git worktree add failed."), {
      attempted: { branch, path },
      ...(added.failure ? { operational: true, failure: added.failure } : {}),
    });
  return { branch, path };
}

// Herdr passes argv unexpanded, so sh expands $HOME; the launcher picks the selected profile's route.
export const ORCHESTRATOR_ARGV = [
  "sh",
  "-c",
  'exec node "$HOME/.agents/hooks/pi/launch.ts" orchestrator',
];

// A fresh worktree of the project at dir, then a space in it that starts the
// managed orchestrator. io: newWorktree's io plus newSpace(args). A newSpace
// error keeps its properties and gains the `worktree` { path, branch }.
export async function newProjectSpace(io, dir, name) {
  const made = await newWorktree(io, dir, name);
  try {
    await io.newSpace({ folder: made.path, argv: ORCHESTRATOR_ARGV });
  } catch (e) {
    const error =
      e !== null && typeof e === "object" ? e : new Error(String(e));
    error.worktree = { path: made.path, branch: made.branch };
    throw error;
  }
  return { path: made.path, branch: made.branch };
}
