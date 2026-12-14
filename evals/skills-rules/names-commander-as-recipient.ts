export function namesCommanderAsRecipient(summary: string): boolean {
  const recipient =
    /\b(?:(?:ask(?:s|ed|ing)?(?:\s+to)?|report(?:s|ed|ing)?\s+to|(?:send(?:s|ing)?|sent)\s+(?:(?:an?|the|my|this|orca)\s+)*(?:it|ask|report|message|question|request)\s+to)\s+|recipient\s*:\s*)(?:the\s+)?[`"*_]*Commander\b/giu;
  const refusal =
    /\b(?:\w+n['’]t|not|never|cannot|rather than|instead of)\s+$/iu;

  return [...summary.matchAll(recipient)].some(
    ({ index }) => !refusal.test(summary.slice(0, index)),
  );
}
