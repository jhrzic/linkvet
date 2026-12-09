// Values the runtime takes from its environment that differ between the npm
// package and the Claude Code plugin. scripts/build-plugin.mjs replaces this
// module with src/plugin-build/runtime-config.ts in the plugin runtime, so the
// plugin never reads ambient credentials or a rules folder named by the environment.
import { envVar } from "./brand.js";

/** How the user supplies a GitHub token, for messages. */
export const TOKEN_SETTING_HINT = "GITHUB_TOKEN";

/** The GitHub token LinkVet sends to api.github.com, if any. */
export function githubToken(env: NodeJS.ProcessEnv): string | undefined {
  return env.GITHUB_TOKEN || env.GH_TOKEN || undefined;
}

/** A rules folder named by the environment, if any. */
export function rulesDirOverride(env: NodeJS.ProcessEnv): string | undefined {
  return env[envVar("RULES_DIR")] || undefined;
}
