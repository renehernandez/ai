// Pi project trust for Herdr projects: the sidebar makes sure Pi trusts each
// project's main checkout and the worktrees root, in ~/.pi/agent/trust.json.
// No `herdr` import: the repository's unit tests run this under Node.
//
// trust.json is Pi 1.7.0's: { "<folder>": true | false | null }, keys sorted,
// two-space JSON and a trailing newline. The closest saved folder decides; a
// saved false is never overwritten.

import { tildePath, worktreeRoot } from "./model.js";

const isObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

// The file Pi keeps trust in, under home.
export const trustFile = (home) =>
  `${home.replace(/\/+$/, "")}/.pi/agent/trust.json`;

// trust.json text to its entries; throws a readable error when Pi would not
// read it. Missing or empty text is no entries yet.
function parseTrust(text) {
  if (text === null || text === undefined || !text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`trust.json is not valid JSON: ${error.message}`);
  }
  if (!isObject(data)) throw new Error("trust.json must be a JSON object.");
  for (const [key, value] of Object.entries(data))
    if (value !== true && value !== false && value !== null)
      throw new Error(
        `trust.json: the value for ${JSON.stringify(key)} must be true, false or null.`,
      );
  return data;
}

function serializeTrust(data) {
  const sorted = {};
  for (const key of Object.keys(data).sort()) sorted[key] = data[key];
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

const parentOf = (dir) => {
  const at = dir.lastIndexOf("/");
  if (at < 0 || dir === "/") return null;
  return at === 0 ? "/" : dir.slice(0, at);
};

// The decided absolute keys as [folder, decision], in file order. Like Pi's
// pathsEqual, a key names the folder it resolves to (trailing /, `.` and
// `..`). Relative keys resolve against Pi's working directory, unknown here,
// so they name no folder.
const decisions = (data) =>
  Object.entries(data)
    .filter(([key, value]) => key.startsWith("/") && value !== null)
    .map(([key, value]) => [join("/", key.split("/")), value]);

// The closest saved decision for dir, as Pi's findNearestTrustEntry walks:
// true, false, or null when no folder up to / decides. The first deciding key
// in file order among those naming a folder wins.
function nearest(data, dir) {
  const decided = decisions(data);
  for (let at = dir; at !== null; at = parentOf(at))
    for (const [key, value] of decided) if (key === at) return value;
  return null;
}

// A folder two keys name with different decisions, or null. Pi takes the
// first in file order, so sorting the keys could change which one decides.
function conflicting(data) {
  const seen = new Map();
  for (const [folder, value] of decisions(data)) {
    if (seen.has(folder) && seen.get(folder) !== value) return folder;
    seen.set(folder, value);
  }
  return null;
}

// trust.json text (or null) with each canonical target trusted. A target
// already trusted is left alone; one whose closest decision is false is
// refused. { text: the new text, or null when nothing changes, added, refused,
// conflict: a folder with conflicting entries, which keeps text null }.
export function planTrust(text, targets) {
  const data = parseTrust(text);
  const added = [];
  const refused = [];
  for (const dir of new Set(targets)) {
    const decision = nearest(data, dir);
    if (decision === false) refused.push(dir);
    if (decision !== null) continue;
    data[dir] = true;
    added.push(dir);
  }
  const conflict = added.length ? conflicting(data) : null;
  if (conflict) return { text: null, added: [], refused, conflict };
  return { text: added.length ? serializeTrust(data) : null, added, refused };
}

const ATTEMPTS = 3;

// Reads trust.json, plans and writes it only over the text it read; a write
// refused because the file changed meanwhile is planned again, up to 3 times.
// io: { read(), write(text, expected) }. Resolves { status, refused } with
// status written, unchanged, conflict (still changing) or error (with message).
export async function saveTrust(io, targets) {
  const failed = (e, refused) => ({
    status: "error",
    message: String(e?.message ?? e),
    refused,
  });
  let refused = [];
  let text;
  try {
    text = (await io.read()) ?? null;
  } catch (e) {
    return failed(e, refused);
  }
  for (let attempt = 1; ; attempt++) {
    let plan;
    try {
      plan = planTrust(text, targets);
    } catch (e) {
      return failed(e, refused);
    }
    refused = plan.refused;
    if (plan.conflict)
      return failed(
        new Error(`trust.json has conflicting entries for ${plan.conflict}.`),
        refused,
      );
    if (plan.text === null) return { status: "unchanged", refused };
    try {
      await io.write(plan.text, text);
      return { status: "written", refused };
    } catch (e) {
      // writeTextFile rejects a stale snapshot without a code: look again.
      let now;
      try {
        now = (await io.read()) ?? null;
      } catch {
        return failed(e, refused);
      }
      if (now === text) return failed(e, refused);
      if (attempt === ATTEMPTS) return { status: "conflict", refused };
      text = now;
    }
  }
}

export const HOME_UNKNOWN = "home folder unknown";
// The skipped root's name in warnings: its setting.
export const ROOT_SETTING = "worktrees.directory";

// Why path may not be trusted without a prompt, or null: an entry covers its
// whole subtree, so /, home and home's ancestors are never trusted.
export function homeBound(path, home) {
  if (!path || path === "/") return "it is /";
  if (path === home) return "it is the home folder";
  if (home.startsWith(`${path}/`)) return "it contains the home folder";
  return null;
}

// The folders to trust: each main checkout and the worktrees root that pass
// the home bound. All canonical; root is null when none was asked for, ''
// for a worktrees.directory of /; rootError is worktreeRoot's error. An
// unknown home trusts nothing. { folders, skipped: [{ path, reason }] }, a
// skipped root's path is ROOT_SETTING and an unknown home's is null.
export function trustTargets({
  checkouts = [],
  root = null,
  rootError = null,
  home,
}) {
  if (!home)
    return { folders: [], skipped: [{ path: null, reason: HOME_UNKNOWN }] };
  const folders = [];
  const skipped = [];
  for (const dir of checkouts) {
    const reason = homeBound(dir, home);
    if (reason) skipped.push({ path: dir, reason });
    else folders.push(dir);
  }
  const reason = rootError ?? (root === null ? null : homeBound(root, home));
  if (reason) skipped.push({ path: ROOT_SETTING, reason });
  else if (root !== null) folders.push(root);
  return { folders: [...new Set(folders)], skipped };
}

// base with each of parts applied as a path segment: empty and `.` segments
// drop, `..` removes the last segment but never climbs above /. A normalized
// absolute path, as Pi's path comparison resolves it.
function join(base, parts) {
  const segments = base.split("/").filter((s) => s && s !== ".");
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") segments.pop();
    else segments.push(part);
  }
  return `/${segments.join("/")}`;
}

// The folder realpath will give for path once it exists: `pwd -P` in it, or in
// its nearest existing ancestor with the rest's `.` and `..` applied. Nothing
// is created; when no folder answers, path itself normalized (as Pi's
// canonicalizePath). exec: Herdr's exec.
export async function canonical(exec, path) {
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const rest = [];
  let dir = clean;
  for (;;) {
    try {
      const r = await exec("pwd", ["-P"], { cwd: dir });
      const top = r.code === 0 ? r.stdout.replace(/\n$/, "") : "";
      if (top.startsWith("/")) return join(top, rest);
    } catch {}
    const up = parentOf(dir);
    if (up === null) return join("/", clean.split("/"));
    rest.unshift(dir.slice(up === "/" ? 1 : up.length + 1));
    dir = up;
  }
}

// Makes sure Pi trusts each main checkout and, given settings ({ text } or
// { error }: settings.json), the worktrees root, in home's trust.json. exec,
// read and write: Herdr's exec, readTextFile and writeTextFile. Resolves
// { warnings }, each a notification: { title, body (when there is one), level }.
export async function ensureTrust({
  exec,
  read,
  write,
  home,
  settings = null,
  checkouts = [],
}) {
  const warnings = [];
  const warn = (title, body, level = "warning") =>
    warnings.push(
      body === undefined ? { title, level } : { title, body, level },
    );
  const known = Boolean(home);
  const real = (path) => canonical(exec, path);
  let root = null;
  let rootError = settings?.error ?? null;
  if (known && settings && !rootError)
    try {
      root = worktreeRoot(settings.text, home);
    } catch (e) {
      rootError = e.message;
    }
  if (root) root = await real(root);
  const where = known ? await real(home) : home;
  const { folders, skipped } = trustTargets({
    checkouts: known ? await Promise.all(checkouts.map(real)) : checkouts,
    root,
    rootError,
    home: where,
  });
  const shown = (path) => tildePath(path, where);
  for (const { path, reason } of skipped)
    if (path) warn("Pi trust skipped", `${shown(path)}: ${reason}`);
    else warn(`Pi trust skipped: ${reason}`);
  if (!folders.length) return { warnings };
  const file = trustFile(home);
  const result = await saveTrust(
    {
      read: () => read(file),
      write: (text, expected) => write(file, text, expected),
    },
    folders,
  );
  for (const dir of result.refused)
    warn("Pi trust kept as Do not trust", shown(dir));
  if (result.status === "error")
    warn("Pi trust not saved", result.message, "error");
  if (result.status === "conflict")
    warn(
      "Pi trust not saved",
      "trust.json kept changing. It is tried again on the next load.",
      "error",
    );
  return { warnings };
}
