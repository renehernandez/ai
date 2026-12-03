import { defineConfig } from "vite-plus";

export default defineConfig({
  // Check-only: the hook rejects unformatted or unlinted staged files and never
  // rewrites them. Run `pnpm run lint-format:write` to fix. A commit that
  // stages only ignored or unsupported files, such as Markdown, has nothing to
  // check and passes.
  staged: {
    "*": "vp check --no-error-on-unmatched-pattern",
  },
  // Oxlint equivalents of the Biome 2.4.16 recommended rules. Not carried
  // over: Biome's import sorting (`sortImports`), Biome's JSON linting, and
  // the Biome recommended rules with no Oxlint equivalent. Type-aware
  // equivalents stay unavailable because type-aware linting is not enabled.
  // Mapped rules left disabled because they flag code Biome accepted:
  // import/consistent-type-specifier-style, no-use-before-define,
  // prefer-template, typescript/no-extraneous-class, unicorn/new-for-builtins.
  lint: {
    plugins: ["eslint", "typescript", "unicorn", "oxc", "vitest"],
    // Biome excluded `.ax` from linting as well as formatting.
    ignorePatterns: [".ax/"],
    rules: {
      // Oxlint defaults turned off because they flag code Biome accepted.
      "unicorn/prefer-string-starts-ends-with": "off",
      "no-unused-expressions": "off",
      "vitest/no-standalone-expect": "off",
      "vitest/valid-expect": "off",
      // Biome ignored unused siblings of an object rest pattern. Setting
      // options replaces Oxlint's default `^_` argument pattern, so restate it.
      "no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      "array-callback-return": "error",
      "default-case-last": "error",
      eqeqeq: "error",
      "no-array-constructor": "error",
      "no-case-declarations": "error",
      "no-constructor-return": "error",
      "no-extra-label": "error",
      "no-fallthrough": "error",
      "no-inner-declarations": "error",
      "no-label-var": "error",
      "no-labels": "error",
      "no-lone-blocks": "error",
      "no-proto": "error",
      "no-prototype-builtins": "error",
      "no-redeclare": "error",
      "no-regex-spaces": "error",
      "no-script-url": "error",
      "no-self-compare": "error",
      "no-sequences": "error",
      "no-template-curly-in-string": "error",
      "no-unneeded-ternary": "error",
      "no-useless-computed-key": "error",
      "no-useless-constructor": "error",
      "prefer-arrow-callback": "error",
      "prefer-const": "error",
      "prefer-exponentiation-operator": "error",
      "prefer-numeric-literals": "error",
      "prefer-object-has-own": "error",
      "prefer-regex-literals": "error",
      "prefer-rest-params": "error",
      radix: "error",
      "typescript/adjacent-overload-signatures": "error",
      "typescript/ban-ts-comment": "error",
      "typescript/ban-types": "error",
      "typescript/consistent-type-imports": "error",
      "typescript/no-empty-interface": "error",
      "typescript/no-empty-object-type": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-invalid-void-type": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/no-unnecessary-type-constraint": "error",
      "typescript/no-unsafe-function-type": "error",
      "typescript/prefer-function-type": "error",
      "typescript/prefer-literal-enum-member": "error",
      "unicorn/no-document-cookie": "error",
      "unicorn/no-instanceof-array": "error",
      "unicorn/no-static-only-class": "error",
      "unicorn/no-useless-switch-case": "error",
      "unicorn/prefer-array-flat-map": "error",
      "unicorn/prefer-array-index-of": "error",
      "unicorn/prefer-date-now": "error",
      "unicorn/prefer-dom-node-text-content": "error",
      "unicorn/prefer-math-min-max": "error",
      "unicorn/prefer-node-protocol": "error",
      "vitest/no-duplicate-hooks": "error",
      "vitest/no-focused-tests": "error",
      "vitest/no-identical-title": "error",
    },
  },
  // Biome's formatter style. Oxfmt formats only the JS, TS, and JSON files
  // Biome formatted; Markdown, YAML, and TOML stay unformatted.
  fmt: {
    printWidth: 80,
    tabWidth: 2,
    useTabs: false,
    semi: true,
    singleQuote: false,
    jsxSingleQuote: false,
    quoteProps: "as-needed",
    trailingComma: "all",
    arrowParens: "always",
    bracketSpacing: true,
    bracketSameLine: false,
    endOfLine: "lf",
    sortPackageJson: false,
    embeddedLanguageFormatting: "off",
    ignorePatterns: [
      "**/*.md",
      "**/*.mdx",
      "**/*.yaml",
      "**/*.yml",
      "**/*.toml",
      "pnpm-lock.yaml",
      ".vite-hooks/",
      ".ax/",
    ],
  },
});
