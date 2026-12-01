import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type RouteTable, validateRoutes } from "../../hooks/pi/launch.ts";

type RoleAssignments = Record<
  string,
  { label?: unknown; routes?: unknown } | null
>;

function resolveAssignment(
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

export function resolvePiRoutes(
  profile: string,
  directory = "hooks/pi/routes",
): RouteTable {
  const assignments = JSON.parse(
    readFileSync(join(directory, "roles.json"), "utf8"),
  ) as RoleAssignments;
  const models = JSON.parse(
    readFileSync(join(directory, `${profile}.json`), "utf8"),
  ) as Record<string, unknown>;
  return validateRoutes(
    Object.fromEntries(
      Object.entries(assignments).map(([role, entry]) => {
        const label = entry?.label;
        const routes = entry?.routes;
        if (typeof label !== "string" || !Array.isArray(routes))
          throw new Error(`Invalid Pi family assignment: ${role}`);
        return [
          role,
          {
            label,
            routes: routes.map((assignment) =>
              resolveAssignment(profile, role, models, assignment),
            ),
          },
        ];
      }),
    ),
  );
}
