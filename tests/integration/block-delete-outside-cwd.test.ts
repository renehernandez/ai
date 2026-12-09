import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateCommand } from "../../hooks/block-delete-outside-cwd.ts";

function withTempDir(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "block-delete-outside-cwd-"));
  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test("allows static deletion targets inside cwd", () => {
  withTempDir((root) => {
    const cwd = join(root, "workspace");
    mkdirSync(join(cwd, "nested"), { recursive: true });
    for (const command of [
      "rm -rf nested/file",
      "rmdir nested",
      "unlink ./file",
      "find . -delete",
      "git clean -fd -- nested",
      "env FOO=bar rm nested/file",
      "{ rm nested/file; }",
      "eval 'rm -rf nested/file'",
      "stdbuf -o0 rm nested/file",
      "git ls-files | xargs grep foo",
    ]) {
      assert.equal(evaluateCommand(command, cwd), undefined, command);
    }
  });
});

test("denies direct, wrapped, piped, and nested-shell deletion outside cwd", () => {
  withTempDir((root) => {
    const cwd = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(cwd);
    mkdirSync(outside);
    for (const command of [
      "rm -rf ../outside",
      `unlink ${join(outside, "file")}`,
      "command rm ../outside",
      "env FOO=bar rm ../outside",
      "sudo -- rm ../outside",
      "sudo -D /tmp rm nested/file",
      "sudo -D/tmp rm nested/file",
      "sudo -R /tmp rm nested/file",
      "sudo -R/tmp rm nested/file",
      "sudo --chdir=/tmp rm nested/file",
      "sudo --chroot=/tmp rm nested/file",
      "sudo -i rm ../outside",
      "sudo -T 1 rm ../outside",
      "true | rm ../outside",
      "sh -c 'rm ../outside'",
      'bash -xc "rm ../outside"',
      "cd nested && rm file",
      "cd .. && find . -exec rm -rf {} +",
      ...["-execdir", "-ok", "-okdir"].map(
        (action) => `cd .. && find . ${action} true {} \\;`,
      ),
      "cd ../outside && sh -c 'rm file'",
      "cd ../outside && env -S 'rm file'",
      'cd "$(rm ../outside)"',
      "if true; then rm ../outside; fi",
      "FOO=bar rm ../outside",
      "> command.log rm ../outside",
      'printf "%s" "$(rm ../outside)"',
      'env -S "rm ../outside"',
      'env -S"rm ../outside"',
      "env -C/tmp rm nested/file",
      "nice rm ../outside",
      "nice -n10 rm ../outside",
      "nohup rm ../outside",
      "timeout 1 rm ../outside",
    ]) {
      const reason = evaluateCommand(command, cwd);
      assert.ok(reason, command);
      assert.ok(reason.target && reason.detail, command);
    }
    assert.deepEqual(evaluateCommand("rm -rf ../outside", cwd), {
      operation: "rm",
      target: "../outside",
      detail: "the target resolves outside cwd",
    });
  });
});

test("fails closed for ambiguous deletion targets and traversal", () => {
  withTempDir((root) => {
    const cwd = join(root, "workspace");
    mkdirSync(cwd);
    for (const command of [
      "rm $TARGET",
      "rm *.tmp",
      "rm {../outside,inside}",
      "find -L . -delete",
      "find . -follow -delete",
      "find -P ../outside -delete",
      "find -- ../outside -delete",
      "find -O3 ../outside -delete",
      "find -E ../outside -delete",
      "find -x ../outside -delete",
      "find -files0-from roots.txt -delete",
      "git --work-tree=../outside clean -fd",
      "git -C../outside clean -fd",
      "git -c core.worktree=../outside clean -fd",
      "git clean -fd -- :/",
      "env -C nested rm file",
      "eval 'rm -rf ../outside'",
      "eval rm -rf ../outside",
      "stdbuf -o0 rm -rf ../outside",
      "echo ../outside | xargs rm -rf",
      "echo ../outside | xargs -n 1 rm -rf",
      "echo x | xargs -J % rm -rf % ../outside",
      "echo ../o | xargs -S 10 rm -rf",
      "echo ../o | xargs --future-flag value rm -rf",
      "echo nested | xargs rm -rf",
      "echo . | xargs -I % find % -delete",
    ]) {
      assert.ok(evaluateCommand(command, cwd), command);
    }
  });
});

test("allows deleting an in-root symlink but denies deleting through it", () => {
  withTempDir((root) => {
    const cwd = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(cwd);
    mkdirSync(outside);
    symlinkSync(outside, join(cwd, "external-link"));

    assert.equal(evaluateCommand("rm external-link", cwd), undefined);
    assert.ok(evaluateCommand("rm external-link/file", cwd));
    assert.ok(evaluateCommand("git -C external-link clean -fd", cwd));
    assert.ok(evaluateCommand("find external-link -delete", cwd));
  });
});

test("leaves unrelated commands unaffected", () => {
  withTempDir((root) => {
    const cwd = join(root, "workspace");
    mkdirSync(cwd);
    for (const command of [
      "printf 'rm ../outside'",
      "git status",
      "cd ..",
      "cd .. && git status",
      "cd .. && find . -name '*.tmp'",
      "cd .. && git status -- clean",
      "find . -name '*.tmp'",
      'printf "$(printf rm)"',
      'printf "%s" "$(find . -name file)"',
    ]) {
      assert.equal(evaluateCommand(command, cwd), undefined, command);
    }
  });
});
