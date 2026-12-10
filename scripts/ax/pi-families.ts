// Family-to-model resolution through a profile's route table, shared by the Pi roles and the evals.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const claudeBridgePackage = "npm:pi-claude-bridge@0.13.0";
export function providerPackage(provider: string): string | undefined {
  return provider === "claude-bridge" ? claudeBridgePackage : undefined;
}

export type Route = { provider: string; model: string; thinking: string };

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

export function resolveAssignment(
  profile: string,
  role: string,
  models: Record<string, unknown>,
  assignment: unknown,
): string {
  if (
    typeof assignment !== "string" ||
    !/^[a-z][a-z0-9-]*:[a-z]+$/u.test(assignment)
  )
    throw new Error(`Invalid Pi family assignment: ${role} ${assignment}`);
  const [family, thinking] = assignment.split(":");
  const model = Object.hasOwn(models, family) ? models[family] : undefined;
  if (typeof model !== "string")
    throw new Error(`Invalid Pi model mapping: ${profile}/${family}`);
  return `${model}:${thinking}`;
}

export function readProfileModels(
  profile: string,
  directory: string,
): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(directory, `${profile}.json`), "utf8"),
  ) as Record<string, unknown>;
}

// One `family:thinking` assignment resolved through a profile's table, as a role's route is.
export function resolvePiFamily(
  profile: string,
  assignment: string,
  directory = "hooks/pi/routes",
): Route {
  return parseRoute(
    resolveAssignment(
      profile,
      "eval",
      readProfileModels(profile, directory),
      assignment,
    ),
  );
}
