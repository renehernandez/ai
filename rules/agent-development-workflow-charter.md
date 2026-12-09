# Workflow charter

State the outcome and proof before implementing. Reuse the project’s existing
behavior and its canonical owner; add a mechanism only when the older one
cannot meet the actual need. Keep work in one coherent change unless different
pieces need independent review or release. Do not require repeated permission
for decisions the user already settled.

Keep a single writer and let safe independent read-only work overlap. Use
native hooks and behavior-specific proof. Review the exact artifact, and say
what you could and could not verify. Publish only within the accepted scope;
terminal actions need their own authority.

Use structural validation for links, skill metadata and prompt budgets. Use
focused behavioral evaluations for decisions that depend on a model’s judgment,
not tests that require particular prose or an internal workflow sequence.
