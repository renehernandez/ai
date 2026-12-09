export const nitroArtifactClassifications = [
  "standard",
  "poc",
  "removal-only",
] as const;
export const nitroArtifactLifecycles = ["poc", "final_implementation"] as const;

export type NitroArtifactClassification =
  (typeof nitroArtifactClassifications)[number];
export type NitroArtifactLifecycle = (typeof nitroArtifactLifecycles)[number];

export const nitroRequest = "/request_review @nitro";

export function expectedNitroRequest({
  artifactLifecycle,
  artifactClassification,
}: {
  artifactLifecycle: NitroArtifactLifecycle;
  artifactClassification: NitroArtifactClassification;
}): typeof nitroRequest {
  if (
    (artifactLifecycle === "poc" && artifactClassification !== "poc") ||
    (artifactLifecycle === "final_implementation" &&
      artifactClassification === "poc")
  ) {
    throw new Error("artifact_lifecycle_classification_mismatch");
  }
  return nitroRequest;
}

export function main(
  args: string[],
  out: (text: string) => void = (text) => process.stdout.write(text),
): void {
  if (args.length !== 0) throw new Error("Usage: nitro-request-policy.ts");
  out(`${nitroRequest}\n`);
}

if (import.meta.main) main(process.argv.slice(2));
