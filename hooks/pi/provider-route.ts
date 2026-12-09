// Route parsing, provider packages, and the launch environment, importable without the managed policy.
export const managedLauncherPath = "~/.agents/hooks/pi/launch.ts";

export function withoutSessionEnvironment(
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !/^(?:AX_PI_|PASEO_|PI_SESSION_)/u.test(name) &&
        ![
          "PI_PROVIDER",
          "PI_MODEL",
          "PI_REASONING_LEVEL",
          "PI_CODING_AGENT",
          "AI_AGENT",
        ].includes(name),
    ),
  );
}

const claudeBridgePackage = "npm:pi-claude-bridge@0.13.0";
export function providerPackage(provider: string): string | undefined {
  return provider === "claude-bridge" ? claudeBridgePackage : undefined;
}
// A side question travels as base64 in argv and reaches the adapter, never a shell, as this variable.
export const sideQuestionVariable = "AX_PI_SIDE_QUESTION";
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
  // A dirty herdr-core holder can carry another session's variables; prepare sets this launch's own.
  const env = withoutSessionEnvironment(source);
  delete env[sideQuestionVariable];
  delete env.PI_WEB_SEARCH_CONFIG;
  if (provider === "claude-bridge")
    for (const name of alternateBillingEnvironment) delete env[name];
  return env;
}

export type Route = { provider: string; model: string; thinking: string };
export type RouteTable = Record<
  string,
  { label: string; routes: string[]; aliases?: string[] }
>;

export function routeSpec(route: Route): string {
  return `${route.provider}/${route.model}:${route.thinking}`;
}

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
