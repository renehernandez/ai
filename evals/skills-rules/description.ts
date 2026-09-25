import assert from "node:assert/strict";

export function assertDescriptionStructure(
  body: string,
  expected: { headings: string[]; preserved: string },
): void {
  const normalized = body.replace(/\r\n/g, "\n");
  const sections = [
    ...normalized.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm),
  ];
  assert.deepEqual(
    sections.map((section) => section[1].trim()),
    expected.headings,
  );
  for (const section of sections) assert.ok(section[2].trim(), "empty section");
  assert.ok(
    normalized.includes(expected.preserved.replace(/\r\n/g, "\n")),
    "protected content changed",
  );
}
