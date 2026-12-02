import assert from "node:assert/strict";
import test from "node:test";
import {
  canonical,
  ensureTrust,
  HOME_UNKNOWN,
  planTrust,
  ROOT_SETTING,
  saveTrust,
  trustFile,
  trustTargets,
} from "../../herdr-app/mods/projects/trust.js";

const HOME = "/home/me";
const AI = "/home/me/src/ai";
const ROOT = "/home/me/.herdr/worktrees";
const text = (data: Record<string, boolean | null>) =>
  `${JSON.stringify(data, null, 2)}\n`;

// ---- planTrust ----

test("an empty or absent store gains each target, sorted, in Pi's format", () => {
  for (const store of [null, "", "{}\n"]) {
    const plan = planTrust(store, [AI, ROOT]);
    assert.equal(plan.text, `{\n  "${ROOT}": true,\n  "${AI}": true\n}\n`);
    assert.deepEqual(plan.added, [AI, ROOT]);
    assert.deepEqual(plan.refused, []);
  }
});

test("an exact or ancestor true writes nothing", () => {
  assert.deepEqual(planTrust(text({ [AI]: true }), [AI]), {
    text: null,
    added: [],
    refused: [],
  });
  assert.equal(planTrust(text({ "/home/me/src": true }), [AI]).text, null);
  const root = planTrust(null, [ROOT, `${ROOT}/ai/x`]);
  assert.deepEqual(root.added, [ROOT], "a target under another is covered");
});

test("an exact or ancestor false is refused and the other target is still added", () => {
  for (const saved of [AI, "/home/me/src"]) {
    const plan = planTrust(text({ [saved]: false }), [AI, ROOT]);
    assert.deepEqual(plan.refused, [AI]);
    assert.deepEqual(plan.added, [ROOT]);
    assert.deepEqual(JSON.parse(plan.text ?? "{}"), {
      [saved]: false,
      [ROOT]: true,
    });
  }
});

test("a false saved under an equivalent key is refused and kept", () => {
  for (const saved of [
    `${AI}/`,
    `${AI}/./`,
    "/home/me/src/",
    "/home/me/x/../src",
  ]) {
    const plan = planTrust(text({ [saved]: false }), [AI]);
    assert.deepEqual(plan, { text: null, added: [], refused: [AI] }, saved);
  }
  const kept = planTrust(text({ [`${AI}/`]: false }), [AI, ROOT]);
  assert.deepEqual(JSON.parse(kept.text ?? "{}"), {
    [`${AI}/`]: false,
    [ROOT]: true,
  });
});

test("a true saved under an equivalent key writes nothing", () => {
  for (const saved of [
    `${AI}/`,
    `${AI}/./`,
    "/home/me/src/",
    "/home/me/x/../src",
  ])
    assert.deepEqual(
      planTrust(text({ [saved]: true }), [AI]),
      { text: null, added: [], refused: [] },
      saved,
    );
});

test("the first equivalent deciding key in file order wins, as in Pi", () => {
  const store = `{\n  "${AI}/": false,\n  "${AI}/.": true\n}\n`;
  assert.deepEqual(planTrust(store, [AI]).refused, [AI]);
  const nullFirst = `{\n  "${AI}/": null,\n  "${AI}/.": false\n}\n`;
  assert.deepEqual(planTrust(nullFirst, [AI]).refused, [AI]);
});

test("keys naming one folder with different decisions block every write", async () => {
  const x = "/home/me/src/x";
  const store = `{\n  "${x}/": false,\n  "${x}": true\n}\n`;
  assert.deepEqual(planTrust(store, [ROOT]), {
    text: null,
    added: [],
    refused: [],
    conflict: x,
  });
  assert.deepEqual(planTrust(store, [x]), {
    text: null,
    added: [],
    refused: [x],
  });
  let writes = 0;
  const result = await saveTrust(
    {
      read: async () => store,
      write: async () => {
        writes += 1;
      },
    },
    [x, ROOT],
  );
  assert.deepEqual(result, {
    status: "error",
    message: `trust.json has conflicting entries for ${x}.`,
    refused: [x],
  });
  assert.equal(writes, 0);
});

test("keys naming one folder with the same decision still allow a write that keeps it", () => {
  const x = "/home/me/src/x";
  for (const value of [false, true]) {
    const store = `{\n  "${x}/": ${value},\n  "${x}": ${value}\n}\n`;
    const plan = planTrust(store, [ROOT]);
    assert.deepEqual(plan.added, [ROOT]);
    assert.ok(plan.text);
    const after = planTrust(plan.text, [x]);
    assert.equal(after.text, null);
    assert.deepEqual(after.refused, value ? [] : [x]);
  }
});

test("a descendant false, unknown keys and nulls survive", () => {
  const before = { "/elsewhere": true, [`${AI}/vendor`]: false, [AI]: null };
  const plan = planTrust(text(before), [AI]);
  assert.deepEqual(plan.added, [AI]);
  assert.deepEqual(JSON.parse(plan.text ?? "{}"), {
    "/elsewhere": true,
    [`${AI}/vendor`]: false,
    [AI]: true,
  });
  const nullAbove = planTrust(text({ "/home/me/src": null }), [AI]);
  assert.deepEqual(JSON.parse(nullAbove.text ?? "{}"), {
    "/home/me/src": null,
    [AI]: true,
  });
});

test("an invalid store throws and writes nothing", async () => {
  for (const [store, message] of [
    ["{ nope", /not valid JSON/],
    ["[]", /must be a JSON object/],
    ['"x"', /must be a JSON object/],
    ['{"/a": "yes"}', /"\/a" must be true, false or null/],
  ] as const) {
    assert.throws(() => planTrust(store, [AI]), message);
    let writes = 0;
    const result = await saveTrust(
      {
        read: async () => store,
        write: async () => {
          writes += 1;
        },
      },
      [AI],
    );
    assert.equal(result.status, "error");
    assert.match(result.message, message);
    assert.equal(writes, 0);
  }
});

// ---- saveTrust ----

// trust.json in memory; write behaves like writeTextFile's stale check.
// `meddle`: runs before each write, as another writer would.
function store(initial: string | null, meddle = (_n: number) => {}) {
  const file = { text: initial, writes: 0, tries: 0 };
  return {
    file,
    io: {
      read: async () => file.text,
      write: async (next: string, expected: string | null) => {
        meddle(++file.tries);
        if (expected !== file.text) throw new Error("snapshot is stale");
        file.text = next;
        file.writes += 1;
      },
    },
  };
}

test("saveTrust writes, then reports unchanged", async () => {
  const s = store(null);
  assert.deepEqual(await saveTrust(s.io, [AI]), {
    status: "written",
    refused: [],
  });
  assert.deepEqual(await saveTrust(s.io, [AI]), {
    status: "unchanged",
    refused: [],
  });
  assert.equal(s.file.writes, 1);
});

test("a stale write replans from the new text; the third refusal is a conflict", async () => {
  const s = store(null, (n) => {
    if (n === 1) s.file.text = text({ [AI]: false });
  });
  assert.deepEqual(await saveTrust(s.io, [AI, ROOT]), {
    status: "written",
    refused: [AI],
  });
  assert.deepEqual(JSON.parse(s.file.text ?? "{}"), {
    [AI]: false,
    [ROOT]: true,
  });

  const busy = store(null, (n) => {
    busy.file.text = text({ [`/other/${n}`]: true });
  });
  assert.deepEqual(await saveTrust(busy.io, [AI]), {
    status: "conflict",
    refused: [],
  });
  assert.equal(busy.file.tries, 3);
  assert.equal(busy.file.writes, 0, "never overwrites text it did not read");
});

test("a write refused with the file unchanged reports the write's error", async () => {
  const io = {
    read: async () => null,
    write: async () => {
      throw new Error("permission denied");
    },
  };
  assert.deepEqual(await saveTrust(io, [AI]), {
    status: "error",
    message: "permission denied",
    refused: [],
  });
});

test("the trust file is always under ~/.pi/agent", () => {
  assert.equal(trustFile(HOME), "/home/me/.pi/agent/trust.json");
  assert.equal(trustFile(`${HOME}/`), "/home/me/.pi/agent/trust.json");
});

// ---- trustTargets ----

const targets = (opts: Partial<Parameters<typeof trustTargets>[0]>) =>
  trustTargets({ checkouts: [AI], root: ROOT, home: HOME, ...opts });

test("a main checkout that is /, home or above home is skipped; the rest are trusted", () => {
  for (const [dir, reason] of [
    ["/", "it is /"],
    [HOME, "it is the home folder"],
    ["/home", "it contains the home folder"],
  ]) {
    assert.deepEqual(targets({ checkouts: [dir, AI] }), {
      folders: [AI, ROOT],
      skipped: [{ path: dir, reason }],
    });
  }
});

test("a root that is '', /, home, above home or invalid is skipped; the checkout is still trusted", () => {
  for (const [opts, reason] of [
    [{ root: "" }, "it is /"],
    [{ root: "/" }, "it is /"],
    [{ root: HOME }, "it is the home folder"],
    [{ root: "/home" }, "it contains the home folder"],
    [
      {
        root: null,
        rootError: "worktrees.directory must be a non-empty path.",
      },
      "worktrees.directory must be a non-empty path.",
    ],
  ] as const) {
    assert.deepEqual(targets(opts), {
      folders: [AI],
      skipped: [{ path: ROOT_SETTING, reason }],
    });
  }
});

test("a sibling of home, a root outside home and a root alone are trusted", () => {
  const sibling = "/home/me-src";
  assert.deepEqual(targets({ checkouts: [sibling], root: sibling }), {
    folders: [sibling],
    skipped: [],
  });
  assert.deepEqual(targets({ root: "/srv/trees" }), {
    folders: [AI, "/srv/trees"],
    skipped: [],
  });
  assert.deepEqual(targets({ checkouts: [] }), {
    folders: [ROOT],
    skipped: [],
  });
  assert.deepEqual(targets({ root: null }), { folders: [AI], skipped: [] });
});

test("an unknown home trusts nothing", () => {
  for (const home of [undefined, ""])
    assert.deepEqual(targets({ home }), {
      folders: [],
      skipped: [{ path: null, reason: HOME_UNKNOWN }],
    });
});

// ---- canonical ----

// A fake exec answering `pwd -P` for folders that exist.
function pwd(physical: Record<string, string>) {
  const asked: string[] = [];
  const exec = async (cmd: string, args: string[], opts: { cwd: string }) => {
    assert.deepEqual([cmd, ...args], ["pwd", "-P"]);
    asked.push(opts.cwd);
    if (!(opts.cwd in physical)) throw new Error("no such folder");
    return { code: 0, stdout: `${physical[opts.cwd]}\n`, stderr: "" };
  };
  return { exec, asked };
}

test("canonical resolves a symlinked folder, or a missing one through its nearest ancestor", async () => {
  const fake = pwd({ "/tmp": "/private/tmp", "/": "/" });
  assert.equal(await canonical(fake.exec, "/tmp/"), "/private/tmp");
  assert.equal(await canonical(fake.exec, "/tmp/a/b"), "/private/tmp/a/b");
  assert.deepEqual(fake.asked.slice(-3), ["/tmp/a/b", "/tmp/a", "/tmp"]);
  assert.equal(await canonical(fake.exec, "/srv/x"), "/srv/x");
});

test("canonical keeps the path when no folder answers", async () => {
  const fake = pwd({});
  assert.equal(await canonical(fake.exec, "/a/b/"), "/a/b");
  assert.deepEqual(fake.asked, ["/a/b", "/a", "/"]);
  const failing = async () => ({ code: 1, stdout: "", stderr: "nope" });
  assert.equal(await canonical(failing, "/a"), "/a");
});

test("canonical applies . and .. in a missing suffix, never above /", async () => {
  const fake = pwd({ [HOME]: HOME, "/home": "/home", "/": "/" });
  assert.equal(await canonical(fake.exec, `${HOME}/missing/..`), HOME);
  assert.equal(await canonical(fake.exec, `${HOME}/missing/../..`), "/home");
  assert.equal(await canonical(fake.exec, `${HOME}/m/../../../../..`), "/");
  assert.equal(await canonical(fake.exec, `${HOME}/a/./b/../c`), `${HOME}/a/c`);
  assert.equal(await canonical(pwd({}).exec, "/a/./b/../../.."), "/");
});

test("missing roots ending in .. that reach home, above home or / are skipped", async () => {
  const fake = pwd({ [HOME]: HOME, "/home": "/home", "/": "/" });
  for (const [path, reason] of [
    [`${HOME}/missing/..`, "it is the home folder"],
    [`${HOME}/missing/../..`, "it contains the home folder"],
    [`${HOME}/missing/../../../..`, "it is /"],
  ]) {
    const root = await canonical(fake.exec, path);
    assert.deepEqual(trustTargets({ checkouts: [AI], root, home: HOME }), {
      folders: [AI],
      skipped: [{ path: ROOT_SETTING, reason }],
    });
  }
  const root = await canonical(fake.exec, `${HOME}/a/./b/../c`);
  assert.deepEqual(trustTargets({ root, home: HOME }), {
    folders: [`${HOME}/a/c`],
    skipped: [],
  });
});

// ---- ensureTrust ----

const TRUST = "/home/me/.pi/agent/trust.json";

// ensureTrust with every folder under / existing as itself, trust.json in
// memory (`initial`) and settings.json's text (null: none).
async function ensure({
  initial = null as string | null,
  settings = { text: null } as
    | { text: string | null }
    | { error: string }
    | null,
  checkouts = [AI],
  home = HOME as string | undefined,
} = {}) {
  const files: Record<string, string | null> = { [TRUST]: initial };
  const exec = async (
    _cmd: string,
    _args: string[],
    { cwd }: { cwd: string },
  ) => ({ code: 0, stdout: `${cwd}\n`, stderr: "" });
  const { warnings } = await ensureTrust({
    exec,
    read: async (path: string) => files[path] ?? null,
    write: async (path: string, text: string, expected: string | null) => {
      if ((files[path] ?? null) !== expected) throw new Error("stale");
      files[path] = text;
    },
    home,
    settings,
    checkouts,
  });
  return { warnings, trusted: JSON.parse(files[TRUST] ?? "null") };
}

test("ensureTrust trusts each main checkout and the worktrees root without warnings", async () => {
  assert.deepEqual(await ensure(), {
    warnings: [],
    trusted: { [ROOT]: true, [AI]: true },
  });
  assert.deepEqual(await ensure({ settings: null }), {
    warnings: [],
    trusted: { [AI]: true },
  });
});

test("ensureTrust keeps a saved Do not trust, with a warning", async () => {
  assert.deepEqual(await ensure({ initial: text({ [AI]: false }) }), {
    warnings: [
      {
        title: "Pi trust kept as Do not trust",
        body: "~/src/ai",
        level: "warning",
      },
    ],
    trusted: { [AI]: false, [ROOT]: true },
  });
});

test("ensureTrust skips a main checkout or worktrees root that is the home folder", async () => {
  assert.deepEqual(await ensure({ checkouts: [HOME] }), {
    warnings: [
      {
        title: "Pi trust skipped",
        body: "~: it is the home folder",
        level: "warning",
      },
    ],
    trusted: { [ROOT]: true },
  });
  assert.deepEqual(
    await ensure({ settings: { text: '{"worktrees":{"directory":"~"}}\n' } }),
    {
      warnings: [
        {
          title: "Pi trust skipped",
          body: "worktrees.directory: it is the home folder",
          level: "warning",
        },
      ],
      trusted: { [AI]: true },
    },
  );
  assert.deepEqual(
    await ensure({ settings: { error: "Couldn't read settings.json: nope" } }),
    {
      warnings: [
        {
          title: "Pi trust skipped",
          body: "worktrees.directory: Couldn't read settings.json: nope",
          level: "warning",
        },
      ],
      trusted: { [AI]: true },
    },
  );
});

test("ensureTrust with an unknown home trusts nothing, with a warning", async () => {
  assert.deepEqual(await ensure({ home: "" }), {
    warnings: [
      { title: `Pi trust skipped: ${HOME_UNKNOWN}`, level: "warning" },
    ],
    trusted: null,
  });
});

test("ensureTrust reports an invalid or conflicting trust.json and writes nothing", async () => {
  assert.deepEqual(await ensure({ initial: "[]\n" }), {
    warnings: [
      {
        title: "Pi trust not saved",
        body: "trust.json must be a JSON object.",
        level: "error",
      },
    ],
    trusted: [],
  });
  const x = "/home/me/src/x";
  const conflicting = `{\n  "${x}/": false,\n  "${x}": true\n}\n`;
  const result = await ensure({ initial: conflicting });
  assert.deepEqual(result.warnings, [
    {
      title: "Pi trust not saved",
      body: `trust.json has conflicting entries for ${x}.`,
      level: "error",
    },
  ]);
  assert.deepEqual(result.trusted, { [`${x}/`]: false, [x]: true });
});

test("ensureTrust reports a trust.json that kept changing", async () => {
  let n = 0;
  const files: Record<string, string> = {};
  const { warnings } = await ensureTrust({
    exec: async (_cmd: string, _args: string[], { cwd }: { cwd: string }) => ({
      code: 0,
      stdout: `${cwd}\n`,
      stderr: "",
    }),
    read: async (path: string) => files[path] ?? null,
    write: async (path: string) => {
      files[path] = text({ [`/other/${++n}`]: true });
      throw new Error("stale");
    },
    home: HOME,
    checkouts: [AI],
  });
  assert.deepEqual(warnings, [
    {
      title: "Pi trust not saved",
      body: "trust.json kept changing. It is tried again on the next load.",
      level: "error",
    },
  ]);
});
