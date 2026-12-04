// charter-contracts: hook-registration
import assert from "node:assert/strict";
import test from "node:test";
import { findForcePush } from "../../hooks/block-agent-force-push.ts";

test("RED hook-registration: denies direct force-push options and force refspecs", () => {
  for (const [command, argument] of [
    ["git push --force origin HEAD", "--force"],
    ["git push origin HEAD --force=true", "--force=true"],
    ["git push -f origin branch", "-f"],
    ["git push -uf origin branch", "-uf"],
    ["git push --force-with-lease origin branch", "--force-with-lease"],
    [
      "git push --force-with-lease=refs/heads/branch:abc origin HEAD:branch",
      "--force-with-lease=refs/heads/branch:abc",
    ],
    ["git push --mirror origin", "--mirror"],
    ["git push origin +HEAD:refs/heads/branch", "+HEAD:refs/heads/branch"],
    ["/usr/bin/git -C repo push origin +main:main", "+main:main"],
  ]) {
    const match = findForcePush(command);
    assert.equal(match?.argument, argument, command);
    assert.match(
      match.detail,
      argument.startsWith("+")
        ? /leading-plus push refspec/u
        : /rewrite the published branch history/u,
    );
  }
});

test("denies glab stack sync because it can force-push managed branches", () => {
  for (const command of [
    "glab stack sync",
    "glab stack sync --update-base",
    "glab --repo rene.hernandez/ai stack sync",
    "env TRACE=1 glab stack sync --skip-mr-creation",
    "glab stack $ACTION",
  ]) {
    const match = findForcePush(command);
    assert.equal(
      match?.argument,
      command.endsWith("$ACTION") ? "$ACTION" : "sync",
      command,
    );
    assert.match(match.detail, /glab stack sync can force-push/u);
  }
});

test("denies wrapped, chained, and literal nested-shell force pushes", () => {
  for (const command of [
    "command git push --force origin branch",
    "env TRACE=1 git push --force-with-lease origin branch",
    "env -S 'git push --force origin branch'",
    "env --split-string='git push --force origin branch'",
    "env -S'git push -f origin branch'",
    "sudo -- git push -f origin branch",
    "nice git push origin +HEAD:branch",
    "setsid git push --force origin branch",
    "timeout 5 git push --force origin branch",
    "timeout --kill-after 2s 5s git push --force origin branch",
    "timeout -s TERM 5s git push --force origin branch",
    "git status && git push --force origin branch",
    "sh -c 'git push --force origin branch'",
    "sh -cx 'git push --force origin branch'",
    'bash -lc "git push origin +HEAD:branch"',
  ]) {
    assert.ok(findForcePush(command), command);
  }
});

test("denies dynamic git-push arguments that could conceal force publication", () => {
  for (const [command, argument] of [
    ["git push $PUSH_ARGS", "$PUSH_ARGS"],
    ['git push origin "$REFSPEC"', "$REFSPEC"],
    ["git push origin $(resolve-ref)", "$"],
    ["git push origin `resolve-ref`", "`resolve-ref`"],
  ]) {
    const match = findForcePush(command);
    assert.equal(match?.argument, argument, command);
    assert.match(match.detail, /dynamic git-push argument/u);
  }
});

test("GREEN hook-registration: allows additive reconciliation and ordinary Git operations", () => {
  for (const command of [
    "git fetch origin main",
    "git merge origin/main",
    "git status",
    "git push origin HEAD:branch",
    "git push --set-upstream origin branch",
    "git push --force-if-includes origin branch",
    "printf '%s' 'git push --force origin branch'",
    "echo git push --force",
  ]) {
    assert.equal(findForcePush(command), undefined, command);
  }
});
