// Variables scoped to one Pi session. herdr-core's holder keeps the environment of the `hc` call that started
// it and hands it to every terminal, so these never reach `hc` or a managed worker.
export const sessionPrefixes = ["AX_PI_", "PASEO_", "PI_SESSION_"];
export const sessionNames = [
  "PI_PROVIDER",
  "PI_MODEL",
  "PI_REASONING_LEVEL",
  "PI_CODING_AGENT",
  "AI_AGENT",
];

// Returns a copy of env without session variables; every other variable passes through unchanged.
export function withoutSessionEnvironment(
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !sessionNames.includes(name) &&
        !sessionPrefixes.some((prefix) => name.startsWith(prefix)),
    ),
  );
}
