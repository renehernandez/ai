// The Herdr terminal lookup shared by /side and space naming; it imports nothing.
type ExecResult = { stdout: string; stderr: string; code: number };
export type ExecOptions = { timeout?: number; signal?: AbortSignal };
export type Exec = (
  command: string,
  args: string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

// The terminal's Herdr space label and parent; undefined when the lookup fails or its JSON does not parse.
// `parent` is null for a confirmed top-level terminal and undefined when missing or malformed.
export async function herdrTerminal(
  exec: Exec,
  terminal: string,
  options?: ExecOptions,
): Promise<
  { space?: string; tab?: string; parent?: string | null } | undefined
> {
  const result = await exec("hc", ["get", terminal, "--json"], options);
  if (result.code !== 0) return undefined;
  let value: { parent?: unknown; labels?: Record<string, unknown> } | null;
  try {
    value = JSON.parse(result.stdout);
  } catch {
    return undefined;
  }
  const text = (field: unknown) =>
    typeof field === "string" && field ? field : undefined;
  const tab = text(value?.labels?.["herdr.tab"]);
  return {
    space: text(value?.labels?.["herdr.space"]),
    ...(tab ? { tab } : {}),
    parent: value?.parent === null ? null : text(value?.parent),
  };
}
