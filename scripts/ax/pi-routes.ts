import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseRoute,
  providerPackage,
  type RouteTable,
} from "../../hooks/pi/provider-route.ts";
import { readProfileModels, resolveAssignment } from "./pi-families.ts";

type RoleAssignments = Record<
  string,
  { label?: unknown; routes?: unknown } | null
>;

const roleNames = ["coordinator", "implementer", "worker", "reviewer"];
const thinkingLevels = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export function packagesForRoutes(table: RouteTable): string[] {
  return [
    ...new Set(
      Object.values(table)
        .flatMap(({ routes }) =>
          routes.map((spec) => providerPackage(parseRoute(spec).provider)),
        )
        .filter((pkg) => pkg !== undefined),
    ),
  ];
}

export function resolvePiRoutes(
  profile: string,
  directory = "hooks/pi/routes",
): RouteTable {
  const assignments = JSON.parse(
    readFileSync(join(directory, "roles.json"), "utf8"),
  ) as RoleAssignments;
  const models = readProfileModels(profile, directory);
  return Object.fromEntries(
    Object.entries(assignments).map(([role, entry]) => {
      const label = entry?.label;
      const aliases = entry?.routes;
      if (
        !roleNames.includes(role) ||
        typeof label !== "string" ||
        !Array.isArray(aliases) ||
        aliases.length === 0 ||
        new Set(aliases).size !== aliases.length ||
        (["implementer", "worker"].includes(role) && aliases.length !== 1)
      )
        throw new Error(`Invalid Pi family assignment: ${role}`);
      const routes = aliases.map((assignment) => {
        const spec = resolveAssignment(profile, role, models, assignment);
        if (!thinkingLevels.includes(parseRoute(spec).thinking))
          throw new Error(
            `Invalid Pi family assignment: ${role} ${assignment}`,
          );
        return spec;
      });
      return [role, { label, aliases, routes }];
    }),
  );
}
