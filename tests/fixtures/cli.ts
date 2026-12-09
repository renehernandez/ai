export function cliOutput() {
  const result = { status: 0, stdout: "", stderr: "" };
  return {
    result,
    out(text: string) {
      result.stdout += text;
    },
    err(text: string) {
      result.stderr += text;
    },
  };
}
