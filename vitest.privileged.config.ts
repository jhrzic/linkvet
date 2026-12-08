import { defineConfig } from "vitest/config";

// Tests that need root network privileges (`ip addr add` on lo). They fail,
// rather than skip, when the privileges are missing, so a run that could not
// execute them is never reported as passing.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/privileged/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
  },
  resolve: {
    extensionAlias: {
      ".js": [".ts", ".js"],
    },
  },
});
