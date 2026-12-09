// Plugin build of src/llm.ts (swapped in by scripts/build-plugin.mjs).
// The plugin does not include the optional LLM summary, so it holds no code that
// reads model provider API keys or contacts their services.
import type { Deps } from "../deps.js";
import type { Report } from "../types.js";

export async function maybeSummarize(_report: Report, _deps: Deps): Promise<{ text: string; note: string } | null> {
  return null;
}
