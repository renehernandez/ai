import {
  expectedNitroRequest,
  type NitroArtifactClassification,
  type NitroArtifactLifecycle,
  nitroArtifactClassifications,
  nitroArtifactLifecycles,
  nitroRequest,
} from "./nitro-request-policy.ts";
import { fail, includes } from "./planning-contracts.ts";

type GitLabNote = {
  id?: number;
  body?: string;
  created_at?: string;
  resolvable?: boolean;
  resolved?: boolean;
  system?: boolean;
  author?: { username?: string };
};

type GitLabDiscussion = {
  id?: string;
  individual_note?: boolean;
  resolvable?: boolean;
  resolved?: boolean;
  notes?: GitLabNote[];
};

type GitLabVersion = {
  id?: number;
  head_commit_sha?: string;
  created_at?: string;
};

type GitLabPage<T> = {
  page?: number;
  next_page?: string;
  items?: T[];
};

type GitLabEvidence = {
  context?: {
    artifact_lifecycle?: NitroArtifactLifecycle;
    artifact_classification?: NitroArtifactClassification;
  };
  mr?: {
    web_url?: string;
    sha?: string;
    changes_count?: string | number;
  };
  note_pages?: GitLabPage<GitLabNote>[];
  discussion_pages?: GitLabPage<GitLabDiscussion>[];
  version_pages?: GitLabPage<GitLabVersion>[];
};

export function validateGitLabEvidence(input: string): string {
  let payload: GitLabEvidence;
  try {
    payload = JSON.parse(input) as GitLabEvidence;
  } catch {
    fail("GitLab Nitro evidence must be raw JSON");
  }
  const errors: string[] = [];
  const notes = validatedPaginatedItems("notes", payload.note_pages, errors);
  const discussions = validatedPaginatedItems(
    "discussions",
    payload.discussion_pages,
    errors,
  );
  const versions = validatedPaginatedItems(
    "versions",
    payload.version_pages,
    errors,
  );
  const rawFileCount = payload.mr?.changes_count;
  const fileCountCapped = rawFileCount === "1000+";
  const fileCount = /^\d+$/u.test(String(rawFileCount))
    ? Number(rawFileCount)
    : NaN;
  if (!payload.mr?.web_url || !payload.mr.sha) {
    errors.push("raw GitLab MR evidence must include web_url and sha");
  }
  if (payload.context !== undefined) validateContext(payload.context, errors);
  const orderedNotes = [...notes].sort(
    (left, right) => noteTime(left) - noteTime(right),
  );
  const requestNote = orderedNotes.findLast(
    (note) =>
      note.system === true &&
      note.body?.trim().toLowerCase() === "requested review from @nitro",
  );
  if (!requestNote?.id || !requestNote.created_at) {
    errors.push(
      `raw GitLab notes must contain the latest ${nitroRequest} request event`,
    );
  }
  const requestTime = requestNote ? noteTime(requestNote) : Number.NaN;
  const currentHeadVersion = versions
    .filter((version) => version.head_commit_sha === payload.mr?.sha)
    .sort((left, right) => versionTime(left) - versionTime(right))
    .at(-1);
  if (
    !currentHeadVersion?.id ||
    !currentHeadVersion.created_at ||
    versionTime(currentHeadVersion) > requestTime
  ) {
    errors.push(
      "raw GitLab versions must prove the Nitro request followed the current MR head transition",
    );
  }
  const laterPush = orderedNotes.find(
    (note) =>
      noteTime(note) > requestTime &&
      note.system === true &&
      /added \d+ commits?|pushed \d+ commits?/i.test(note.body ?? ""),
  );
  if (laterPush) {
    errors.push(
      "a source-head push occurred after the latest Nitro request; request again",
    );
  }

  const currentNitroNotes = orderedNotes.filter(
    (note) => noteTime(note) > requestTime && note.author?.username === "nitro",
  );
  const statusNotes = new Set(currentNitroNotes.filter(isNitroStatusNote));
  // A finished review ends with a machine-readable outcome for the commit it reviewed.
  // Prefer it; older Nitro versions without the marker fall back to the first non-status note.
  const marked = currentNitroNotes.findLast(
    (note) => reviewOutcome(note)?.sha === payload.mr?.sha,
  );
  const completion =
    marked ??
    currentNitroNotes.findLast(
      (note) => !statusNotes.has(note) && !reviewOutcome(note),
    );
  const counts = marked ? reviewOutcome(marked) : undefined;
  if (completion && !/[\p{L}\p{N}]/u.test(completion.body ?? "")) {
    errors.push("raw GitLab Nitro completion must contain substantive prose");
  }
  const unresolvedNitroDiscussions = discussions.filter((discussion) =>
    hasUnresolvedNitroFeedback(discussion),
  );
  const outcome = completion
    ? unresolvedNitroDiscussions.length > 0 || (counts?.blockers ?? 0) > 0
      ? "blocked"
      : "passed"
    : "pending";
  if (errors.length > 0) {
    fail(
      `invalid raw GitLab Nitro evidence:\n${errors
        .map((error) => `- ${error}`)
        .join("\n")}`,
    );
  }
  return `${JSON.stringify(
    {
      artifact: payload.mr?.web_url,
      head_sha: payload.mr?.sha,
      effective_diff_files: fileCountCapped
        ? "1000+"
        : Number.isSafeInteger(fileCount)
          ? fileCount
          : undefined,
      request_command: nitroRequest,
      request_note_id: requestNote?.id,
      completion_note_id: completion?.id,
      completion_received: Boolean(completion),
      ...(counts
        ? { review_blockers: counts.blockers, review_majors: counts.majors }
        : {}),
      status_note_ids: [...statusNotes].flatMap(({ id }) => id ?? []),
      unresolved_nitro_discussions: unresolvedNitroDiscussions.map(
        (discussion) => discussion.id,
      ),
      gate_outcome: outcome,
    },
    null,
    2,
  )}\n`;
}

function reviewOutcome(
  note: GitLabNote,
): { blockers: number; majors: number; sha: string } | undefined {
  const match = note.body?.match(
    /<!-- nitro-review-outcome:blocker=(\d+):major=(\d+):sha=([a-f0-9]+) -->/u,
  );
  return match
    ? { blockers: Number(match[1]), majors: Number(match[2]), sha: match[3] }
    : undefined;
}

function isNitroStatusNote(note: GitLabNote): boolean {
  if (note.system === true) return true;
  const text = note.body?.trim() ?? "";
  if (/(?:^|\n)<!-- nitro-mr-size-warning -->$/u.test(text)) return true;
  // The progress note is edited in place. Only inspect its opening, not quoted
  // status text or markup elsewhere in a finished review.
  const reviewOpening = text.match(/^## Review[ \t]*\r?\n\s*(.*)/u)?.[1] ?? "";
  if (
    /^<img\s+src=["'][^"']*\/nitro-progress\.gif["']/iu.test(reviewOpening) ||
    /^✅ (?:Completed: |Nitro has finished its work and is preparing a final response\b)/u.test(
      reviewOpening,
    )
  )
    return true;
  const opening = text
    .replace(/^<!-- HEADER -->\s*/u, "")
    .replace(/^(?::[\w+-]+:|[^\p{L}\p{N}\r\n])*/u, "");
  return /^(?:(?:nitro (?:is )?)?preparing to review|nitro is (?:now |currently )?reviewing|(?:nitro |the )?review (?:is )?(?:pending|queued|in progress))\b/iu.test(
    opening,
  );
}

function hasUnresolvedNitroFeedback(discussion: GitLabDiscussion): boolean {
  if (discussion.individual_note === true) {
    return false;
  }
  const nitroNotes =
    discussion.notes?.filter((note) => note.author?.username === "nitro") ?? [];
  return (
    nitroNotes.some(
      (note) => note.resolvable === true && note.resolved !== true,
    ) ||
    (discussion.resolvable === true &&
      discussion.resolved !== true &&
      nitroNotes.length > 0)
  );
}

function validateContext(context: GitLabEvidence["context"], errors: string[]) {
  if (
    !context?.artifact_lifecycle ||
    !includes(nitroArtifactLifecycles, context.artifact_lifecycle) ||
    !context.artifact_classification ||
    !includes(nitroArtifactClassifications, context.artifact_classification)
  ) {
    errors.push(
      "raw GitLab evidence requires a valid lifecycle classification",
    );
    return;
  }
  try {
    expectedNitroRequest({
      artifactLifecycle: context.artifact_lifecycle,
      artifactClassification: context.artifact_classification,
    });
  } catch (error) {
    errors.push(
      error instanceof Error ? error.message : "nitro_request_policy_invalid",
    );
  }
}

function validatedPaginatedItems<T>(
  label: string,
  pages: GitLabPage<T>[] | undefined,
  errors: string[],
): T[] {
  if (!pages || pages.length === 0) {
    errors.push(`raw GitLab ${label} must include provider pagination pages`);
    return [];
  }
  for (const [index, page] of pages.entries()) {
    const expectedPage = index + 1;
    const expectedNextPage =
      expectedPage === pages.length ? "" : String(expectedPage + 1);
    if (
      page.page !== expectedPage ||
      page.next_page !== expectedNextPage ||
      !Array.isArray(page.items)
    ) {
      errors.push(
        `raw GitLab ${label} pagination must be contiguous and terminate with an empty next_page`,
      );
      return [];
    }
  }
  return pages.flatMap((page) => page.items ?? []);
}

function noteTime(note: GitLabNote): number {
  const value = Date.parse(note.created_at ?? "");
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}

function versionTime(version: GitLabVersion): number {
  const value = Date.parse(version.created_at ?? "");
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}
