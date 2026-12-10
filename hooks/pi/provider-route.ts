// Resolved Pi model routes and their provider packages.
const claudeBridgePackage = "npm:pi-claude-bridge@0.13.0";
export function providerPackage(provider: string): string | undefined {
  return provider === "claude-bridge" ? claudeBridgePackage : undefined;
}

// Keep the live eval on the chosen Claude subscription, not an ambient API key.
const alternateBillingEnvironment = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_OAUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

export function launchEnvironment(
  provider: string,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = { ...source };
  if (provider === "claude-bridge")
    for (const name of alternateBillingEnvironment) delete env[name];
  return env;
}

export type Route = { provider: string; model: string; thinking: string };
export type RouteTable = Record<
  string,
  { label: string; routes: string[]; aliases?: string[] }
>;

export function parseRoute(spec: string): Route {
  const slash = spec.indexOf("/");
  const colon = spec.lastIndexOf(":");
  if (slash <= 0 || colon <= slash + 1 || colon === spec.length - 1)
    throw new Error(`Invalid managed route: ${spec}`);
  return {
    provider: spec.slice(0, slash),
    model: spec.slice(slash + 1, colon),
    thinking: spec.slice(colon + 1),
  };
}
