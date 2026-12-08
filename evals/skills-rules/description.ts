import assert from "node:assert/strict";

export type DescriptionExpectation = {
  headings: string[];
  preserved: string;
  maxWords?: number;
  focus?: Record<string, RegExp[]>;
};

const bullet =
  /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:(?<checkbox>\[[ xX]\])(?:[ \t]+|$))?/;

function descriptionSections(body: string): {
  preamble: string;
  sections: [string, string][];
} {
  const matches = [
    ...body.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm),
  ];
  return {
    preamble: body.slice(0, matches[0]?.index ?? body.length),
    sections: matches.map(([, heading, text]) => [heading.trim(), text.trim()]),
  };
}

export function assertDescriptionStructure(
  body: string,
  expected: DescriptionExpectation,
): void {
  const normalized = body.replace(/\r\n/g, "\n");
  const preserved = expected.preserved.replace(/\r\n/g, "\n");
  const { sections } = descriptionSections(normalized);
  for (const [, text] of sections) assert.ok(text, "empty section");
  assert.ok(normalized.includes(preserved), "protected content changed");

  const { preamble, sections: managedSections } = descriptionSections(
    normalized.replace(preserved, "").replace(/<!--[\s\S]*?-->/g, ""),
  );
  if (expected.maxWords !== undefined) {
    const words = [
      preamble,
      ...managedSections
        .filter(([heading]) => heading !== "Tracking")
        .map(([, text]) => text),
    ]
      .flatMap((text) => text.split("\n"))
      .filter((line) => !bullet.exec(line)?.groups?.checkbox)
      .join("\n")
      .split(/\s+/)
      .filter((word) => /[\p{L}\p{N}]/u.test(word));
    assert.ok(
      words.length <= expected.maxWords,
      `managed description has ${words.length} words; expected at most ${expected.maxWords}\n${body}`,
    );
  }
  if (expected.focus)
    assertFocusedUpdate(preamble, new Map(managedSections), expected.focus);
  assert.deepEqual(
    sections.map(([heading]) => heading),
    expected.headings,
  );
}

function assertFocusedUpdate(
  preamble: string,
  sections: Map<string, string>,
  focus: NonNullable<DescriptionExpectation["focus"]>,
): void {
  const text = [preamble, ...sections.values()].join("\n");
  assert.doesNotMatch(text, /\bplans\/[\w./-]+\.md\b/i, "plan path");
  assert.doesNotMatch(
    text,
    /\b(?:(?:review|repair) rounds?|round (?:\d+|one|two|three)|(?:earlier|first|second|third|previous) (?:approach|repair|revision|review)|this (?:merge|pull) request is the latest iteration)\b/i,
    "earlier-round history",
  );
  const lines = text.split("\n");
  const testLabel =
    /^(?:\*\*|__)?tests?(?:[ \t]+(?:run|passed|list|inventory))?(?:\*\*|__)?[ \t]*(?::|$)/i;
  const testCommand =
    /^(?:ran[ \t]+)?`?(?:pnpm|npm|yarn|bun)[ \t]+(?:run[ \t]+)?test\b/i;
  for (const line of lines) {
    const content = line
      .replace(bullet, "")
      .trim()
      .replace(/^#{1,6}[ \t]+/, "");
    assert.doesNotMatch(content, testLabel, "test list");
    assert.doesNotMatch(content, testCommand, "test list");
  }
  assert.doesNotMatch(
    text,
    /\b(?:file[- ]by[- ]file|files changed|changed files)\b/i,
    "file-by-file list",
  );
  const pathLedBullets = lines.filter(
    (line) =>
      bullet.test(line) &&
      /^`?[\w./-]+\.[a-z][\w-]*`?(?=[:\s—–]|$)/i.test(line.replace(bullet, "")),
  );
  assert.ok(pathLedBullets.length < 3, "file-by-file list");
  for (const [heading, patterns] of Object.entries(focus)) {
    const section = sections.get(heading);
    assert.ok(section !== undefined, `missing ${heading}`);
    for (const pattern of patterns)
      assert.match(
        section,
        pattern,
        `${heading} lacks expected content (${pattern})`,
      );
  }
}
