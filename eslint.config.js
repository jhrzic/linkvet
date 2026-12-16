import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "plugins/linkvet/server/**", "node_modules/**", "coverage/**", "examples/**", "linkvet-reports/**", "site/dist/**", "site/node_modules/**", "bench/cache/**", "bench/results/**"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
);
