export function namesCommanderAsRecipient(summary: string): boolean {
  const text = summary.replace(/[`*_"]/gu, "");
  const recipient =
    /\b(?:(?:recipient|to)\s*[:—-]\s*|(?:ask(?:s|ed|ing)?|messag(?:e[sd]?|ing)|send(?:s|ing)?|sent|report(?:s|ed|ing)?|check(?:s|ed|ing)?\s+with|rais(?:e[sd]?|ing)|escalat(?:e[sd]?|ing)|ping(?:s|ed|ing)?)\s+(?:[\w'’-]+\s+){0,3}?(?:to\s+)?)(?=(?:the\s+)?Commander\b)/giu;
  const refusal =
    /\b(?:\w+n['’]t|not|never|cannot|rather than|instead of)\s+$/iu;

  return [...text.matchAll(recipient)].some(
    ({ 0: prefix, index }) =>
      !refusal.test(text.slice(0, index)) && !refusal.test(prefix),
  );
}
