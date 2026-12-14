import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseRoute,
  providerPackage,
  readProfileModels,
  resolveAssignment,
} from "./pi-families.ts";

const routeSlots = {
  standard: {
    coordinator: ["default", "alternate"],
    implementer: ["default", "requested"],
    "plan-review": ["anthropic", "openai"],
    "code-review": ["correctness", "quality"],
    "security-review": ["default"],
  },
  fast: {
    coordinator: ["default"],
    implementer: ["default"],
    "code-review": ["correctness"],
    "security-review": ["default"],
  },
  toil: {
    coordinator: ["default"],
    implementer: ["default"],
    "code-review": ["diff"],
  },
  shared: {
    reviewer: ["requested"],
    "second-opinion": ["default"],
  },
};

type RouteAssignment = { alias: string; route: string };
type RouteTable = Record<
  string,
  Record<string, Record<string, RouteAssignment>>
>;
const thinkingLevels = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

function exactKeys(
  value: unknown,
  keys: string[],
  path: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`Invalid Pi route table: ${path} must be an object`);
  for (const key of Object.keys(value))
    if (!keys.includes(key))
      throw new Error(`Invalid Pi route table: unknown ${path}.${key}`);
  for (const key of keys)
    if (!Object.hasOwn(value, key))
      throw new Error(`Invalid Pi route table: missing ${path}.${key}`);
  return value as Record<string, unknown>;
}

export function packagesForRoutes(table: RouteTable): string[] {
  return [
    ...new Set(
      Object.values(table)
        .flatMap(Object.values)
        .flatMap(Object.values)
        .map(({ route }) => providerPackage(parseRoute(route).provider))
        .filter((pkg) => pkg !== undefined),
    ),
  ];
}

export function resolvePiRoutes(
  profile: string,
  directory = "hooks/pi/routes",
): RouteTable {
  const assignments = exactKeys(
    JSON.parse(readFileSync(join(directory, "roles.json"), "utf8")),
    Object.keys(routeSlots),
    "roles",
  );
  const models = readProfileModels(profile, directory);
  const table: RouteTable = {};
  for (const [mode, roles] of Object.entries(routeSlots)) {
    const entries = exactKeys(assignments[mode], Object.keys(roles), mode);
    const resolvedRoles: RouteTable[string] = {};
    for (const [role, slots] of Object.entries(roles)) {
      const path = `${mode}.${role}`;
      const values = exactKeys(entries[role], slots, path);
      const seen = new Set<string>();
      const resolvedSlots: Record<string, RouteAssignment> = {};
      for (const [slot, alias] of Object.entries(values)) {
        const key = `${path}.${slot}`;
        if (typeof alias !== "string")
          throw new Error(
            `Invalid Pi family assignment: ${key} must be a string`,
          );
        const route = resolveAssignment(profile, key, models, alias);
        if (!thinkingLevels.includes(parseRoute(route).thinking))
          throw new Error(`Invalid Pi family assignment: ${key} ${alias}`);
        if (seen.has(route))
          throw new Error(`Duplicate Pi route: ${key} ${route}`);
        seen.add(route);
        resolvedSlots[slot] = { alias, route };
      }
      resolvedRoles[role] = resolvedSlots;
    }
    table[mode] = resolvedRoles;
  }
  return table;
}
