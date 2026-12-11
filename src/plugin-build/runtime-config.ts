// Plugin build of src/runtime-config.ts (swapped in by scripts/build-plugin.mjs).
// It has no runtime imports, so it can stand in for the original at lib/runtime-config.js.
//
// The plugin reads no ambient credential: its only token is the plugin's own
// github_token setting, which scripts/plugin-env.mjs hands over as
// LINKVET_PLUGIN_GITHUB_TOKEN. The rules are always the ones shipped in server/rules.

export const GITHUB_SETTING_HINT = "the plugin's github_token setting";

export function githubToken(env: NodeJS.ProcessEnv): string | undefined {
  return env.LINKVET_PLUGIN_GITHUB_TOKEN || undefined;
}

export function rulesDirOverride(_env: NodeJS.ProcessEnv): string | undefined {
  return undefined;
}
