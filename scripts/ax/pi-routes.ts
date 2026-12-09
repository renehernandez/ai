import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateRoutes } from "../../hooks/pi/launch.ts";
import type { RouteTable } from "../../hooks/pi/provider-route.ts";
import { readProfileModels, resolveAssignment } from "./pi-families.ts";

type RoleAssignments = Record<
  string,
  { label?: unknown; routes?: unknown } | null
>;

export function resolvePiRoutes(
  profile: string,
  directory = "hooks/pi/routes",
): RouteTable {
  const assignments = JSON.parse(
    readFileSync(join(directory, "roles.json"), "utf8"),
  ) as RoleAssignments;
  const models = readProfileModels(profile, directory);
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
            ...(role === "reviewer" ? { aliases: routes } : {}),
            routes: routes.map((assignment) =>
              resolveAssignment(profile, role, models, assignment),
            ),
          },
        ];
      }),
    ),
  );
}
