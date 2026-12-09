import {
  finalImplementationReviewerCatalog,
  planningReviewerCatalog,
  reviewerCatalog,
} from "./review-contract.ts";

export function main(
  out: (text: string) => void = (text) => process.stdout.write(text),
): void {
  out(
    `${JSON.stringify({
      planning: planningReviewerCatalog.map((id) => ({
        id,
        ...reviewerCatalog[id],
      })),
      implementation: finalImplementationReviewerCatalog.map((id) => ({
        id,
        ...reviewerCatalog[id],
      })),
    })}\n`,
  );
}

if (import.meta.main) main();
