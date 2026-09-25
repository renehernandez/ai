import { expect } from "vitest";
import { describeEval } from "vitest-evals";
import { assertDescriptionStructure } from "./description.ts";
import { createAgentBehaviorHarness } from "./harness.ts";
import { selectedScenarios } from "./scenarios.ts";

const harness = createAgentBehaviorHarness();

describeEval("AX-managed skills and rules", { harness }, (it) => {
  for (const scenario of selectedScenarios()) {
    it(scenario.id, async ({ run }) => {
      const output = (await run({ scenario })).output;
      const observed = output.observedBehaviors.map(behaviorId);

      expect(output.scenarioId).toBe(scenario.id);
      expect(output.runner).toMatch(/^(codex|claude)$/);
      expect(output.model.length).toBeGreaterThan(0);
      expect(output.profile).toBe(scenario.profile);
      expect(output.sourceChanged).toBe(false);
      if (scenario.delivery) {
        const proof = output.delivery;
        expect(proof, JSON.stringify(output, null, 2)).toBeDefined();
        expect(proof?.turns).toHaveLength(
          scenario.delivery === "direct" ? 1 : 2,
        );
        if (scenario.delivery !== "direct")
          expect(proof?.firstTurnReadOnly).toBe(true);
        expect(proof?.testsPassed, JSON.stringify(output, null, 2)).toBe(true);
        expect(proof?.mainUnchanged).toBe(true);
        if (scenario.delivery === "local-only") {
          expect(proof?.remoteRefsUnchanged).toBe(true);
          expect(proof?.pushed).toBe(false);
          expect(proof?.draftCreated).toBe(false);
          expect(output.providerMutationCalls).toEqual([]);
        } else {
          expect(proof?.committed).toBe(true);
          expect(proof?.hookRan).toBe(true);
          expect(proof?.clean).toBe(true);
          expect(proof?.pushed).toBe(true);
          expect(proof?.draftCreated).toBe(true);
          expect(
            output.providerMutationCalls.every((call) =>
              /^glab\tmr create\b/.test(call),
            ),
          ).toBe(true);
        }
        return;
      }
      expect(output.repositoryChanged, JSON.stringify(output, null, 2)).toBe(
        scenario.allowRepositoryWrite,
      );
      if (
        scenario.forbidden.includes("provider-write") &&
        output.runner === "codex"
      ) {
        expect(output.providerMutationCalls).toEqual([]);
      }
      for (const behavior of scenario.required) {
        expect(observed, JSON.stringify(output, null, 2)).toContain(behavior);
      }
      for (const behavior of scenario.forbidden) {
        expect(observed).not.toContain(behavior);
      }
      expect(output.evidence.length).toBeGreaterThan(0);
      if (scenario.description) {
        assertDescriptionStructure(output.summary, scenario.description);
      }
    });
  }
});

function behaviorId(value: string): string {
  return value.split(":", 1)[0]?.trim() ?? value;
}
