// ESLint flat config. Type-aware linting for our TypeScript; a lighter, type-free pass
// for the plain-JS tests. Formatting is Prettier's job — `eslint-config-prettier` (last)
// switches off any rule that would fight it. See docs/dev/ci.md.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  // Not our code / generated output.
  // playwright-report/ + test-results/ are the e2e run's generated artifacts (gitignored).
  // .claude/ is gitignored (Claude Code's own worktrees — full checkouts of other branches,
  // each of which lints itself); CI never checks it out, so ignore it here too or a local
  // `npm test` goes red on files that aren't part of this checkout.
  {
    ignores: ["**/dist/", ".claude/", "test-results.xml", "test-results/", "playwright-report/"],
  },

  js.configs.recommended,

  // The product: type-aware rules (these are the ones that catch floating/misused
  // promises — the class of bug that made ops' heartbeat test flaky).
  {
    files: ["**/*.ts"],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // JSON.parse and the Docker-socket payloads are untyped at the boundary; we validate
      // them at runtime. The "unsafe *" rules fire on that boundary. They stay `warn` severity
      // (so a bare `eslint .` during dev is non-fatal), but the gate runs `eslint --max-warnings=0`
      // (see package.json `lint`), so any warning fails it — type the boundary (a small type or
      // guard, as in screen.ts / stack.ts) instead of leaving an `any`.
      "@typescript-eslint/no-unsafe-assignment": "warn",
      "@typescript-eslint/no-unsafe-member-access": "warn",
      "@typescript-eslint/no-unsafe-call": "warn",
      "@typescript-eslint/no-unsafe-argument": "warn",
      "@typescript-eslint/no-unsafe-return": "warn",
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },

  // The tests are plain ESM JS, not in any tsconfig — lint them without type info.
  {
    files: ["test/**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },

  // The e2e harness awaits its Stack lifecycle helpers uniformly (readable specs), even though
  // some are synchronous under the hood (execSync). Allow that one convention in test-only code;
  // the promise-safety rules that matter (await-thenable, no-floating-promises) stay ON.
  {
    files: ["test/e2e/**/*.ts"],
    rules: { "@typescript-eslint/require-await": "off" },
  },

  // Must be last: turns off ESLint rules that would conflict with Prettier.
  prettier,
);
