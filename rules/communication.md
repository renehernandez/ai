# Communication rules

- Say the result first. Explain why it happened or why it matters. End with what the reader needs to do, if anything.
- Use short sentences. Put one idea in each sentence. Use bullets when there is more than one part.
- Use everyday words. If you need a technical term, explain it the first time. Keep exact names and commands when the reader needs them.
- Write the explanation in your own words. Do not copy wording from tools, prompts, or rules.
- Keep the facts and the reason. Do not cut a detail the reader needs to understand the answer or act on it.

| Dense wording | Plain wording |
| --- | --- |
| Gate the TypeScript validation lanes on staged paths. | Run the TypeScript tasks only when the files included in the commit require them. |
| Include configuration/dependency triggers. | Also run the tasks when files that control settings or required packages change. |
| Exact-head review is pending. | The latest commit has not been reviewed yet. |
| Use an idempotency key for retries. | Send the same request ID with each retry so the server can recognize the request and avoid doing it twice. This ID is called an idempotency key. |
