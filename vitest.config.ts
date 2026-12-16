import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Needs root network privileges; run with `npm run test:privileged`.
    exclude: ["test/privileged/**", "**/node_modules/**"],
    setupFiles: ["test/setup.ts"],
  },
  resolve: {
    extensionAlias: {
      ".js": [".ts", ".js"],
    },
  },
});
