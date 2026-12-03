// Family-to-model resolution through a profile's route table, shared by the Pi roles and the evals.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseRoute, type Route } from "../../hooks/pi/provider-route.ts";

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
