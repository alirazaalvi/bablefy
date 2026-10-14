import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

// UX-2: a button whose only content is icon components must carry an accessible name.
const lokalize = {
  rules: {
    "icon-button-needs-label": {
      meta: {
        type: "problem",
        schema: [],
        messages: { missing: "Icon-only buttons need an aria-label, aria-labelledby or title." },
      },
      create(context) {
        const NAMES = new Set(["Button", "button"]);
        const LABELS = new Set(["aria-label", "aria-labelledby", "title"]);
        return {
          JSXElement(node) {
            const open = node.openingElement;
            if (open.name.type !== "JSXIdentifier" || !NAMES.has(open.name.name)) return;
            if (
              open.attributes.some(
                (a) => a.type === "JSXSpreadAttribute" || (a.name && LABELS.has(a.name.name)),
              )
            )
              return;
            const meaningful = node.children.filter(
              (c) => !(c.type === "JSXText" && c.value.trim() === ""),
            );
            if (meaningful.length === 0) return;
            const iconOnly = meaningful.every(
              (c) =>
                c.type === "JSXElement" &&
                c.openingElement.selfClosing &&
                /^[A-Z]/.test(c.openingElement.name.name ?? ""),
            );
            if (iconOnly) context.report({ node, messageId: "missing" });
          },
        };
      },
    },
  },
};

export default tseslint.config(
  { ignores: ["dist", ".output", ".vinxi"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    // UX-1 / UX-2: colors come from design tokens and icon-only controls are named.
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/styles.css",
      "src/lib/error-page.ts",
      "src/components/ui/chart.tsx",
      "src/test/**",
    ],
    plugins: { lokalize },
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/#[0-9a-fA-F]{3,8}\\b/]",
          message: "Use design tokens from src/styles.css instead of hex color literals.",
        },
        {
          selector: "TemplateElement[value.raw=/#[0-9a-fA-F]{3,8}\\b/]",
          message: "Use design tokens from src/styles.css instead of hex color literals.",
        },
      ],
      "lokalize/icon-button-needs-label": "error",
    },
  },
  eslintPluginPrettier,
);
