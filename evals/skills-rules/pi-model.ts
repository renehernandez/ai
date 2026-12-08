// Pi eval model selection: a model family resolved through the selected AX profile's route table, as for the Pi
// roles. Import-safe: it reaches neither the managed launcher, its policy, nor runtime sync.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolvePiFamily } from "../../scripts/ax/pi-families.ts";
import {
  defaultRuntimeRoot,
  effectiveProfile,
} from "../../scripts/ax/profile-state.ts";

export type EvalModel = {
  profile: string;
  family: string;
  provider: string;
  model: string;
};

// The space-name evals run unless only a legacy Codex or Claude lane is selected.
export function spaceNameEvalSelected(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    !env.AX_EVAL_RUNNER ||
    Boolean(env.AX_EVAL_FAMILY?.trim()) ||
    Boolean(env.AX_EVAL_PROFILE?.trim())
  );
}

export function readEvalModel(
  env: NodeJS.ProcessEnv = process.env,
  options: { runtimeRoot?: string; sourceRoot?: string } = {},
): EvalModel {
  const sourceRoot =
    options.sourceRoot ?? resolve(import.meta.dirname, "../..");
  const family = env.AX_EVAL_FAMILY?.trim() || "sonnet";
  try {
    const config = JSON.parse(
      readFileSync(join(sourceRoot, "ax.config.json"), "utf8"),
    ) as { profiles: Record<string, unknown> };
    const profile = effectiveProfile(
      config,
      options.runtimeRoot ?? defaultRuntimeRoot(),
      env.AX_EVAL_PROFILE?.trim() || undefined,
    );
    if (!profile)
      throw new Error(
        "no AX profile is selected; run vp run ax sync --profile <name> or set AX_EVAL_PROFILE",
      );
    const { provider, model } = resolvePiFamily(
      profile,
      `${family}:off`,
      join(sourceRoot, "hooks/pi/routes"),
    );
    return { profile, family, provider, model };
  } catch (error) {
    throw new Error(`eval_setup_error: ${(error as Error).message}`);
  }
}
