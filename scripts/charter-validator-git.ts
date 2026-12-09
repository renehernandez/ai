import { resolve } from "node:path";

function withoutGitRepositoryEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
  delete env.GIT_DIR;
  delete env.GIT_INDEX_FILE;
  delete env.GIT_OBJECT_DIRECTORY;
  delete env.GIT_PREFIX;
  delete env.GIT_QUARANTINE_PATH;
  delete env.GIT_WORK_TREE;
  return env;
}

export function gitRepositoryEnv(
  root: string,
  inheritedIndex = process.env.GIT_INDEX_FILE,
): NodeJS.ProcessEnv {
  const env = withoutGitRepositoryEnv();
  if (inheritedIndex) {
    env.GIT_INDEX_FILE = resolve(root, inheritedIndex);
    if (process.env.GIT_OBJECT_DIRECTORY) {
      env.GIT_OBJECT_DIRECTORY = process.env.GIT_OBJECT_DIRECTORY;
    }
    if (process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES) {
      env.GIT_ALTERNATE_OBJECT_DIRECTORIES =
        process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
    }
  }
  return env;
}
