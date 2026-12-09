// Only for synchronous calls into runtime code that reads the ambient process.
// Restore even on failure; never hold a scope across an await.
export function withProcessScope<T>(
  options: { env: NodeJS.ProcessEnv; cwd?: string },
  run: () => T,
): T {
  const previous = process.env;
  const cwd = process.cwd();
  try {
    process.env = options.env;
    if (options.cwd) process.chdir(options.cwd);
    return run();
  } finally {
    process.env = previous;
    if (options.cwd) process.chdir(cwd);
  }
}
