// Plugin build of src/intel.ts (swapped in by scripts/build-plugin.mjs).
// The plugin does not include the optional threat-intel lookups, so it holds no
// code that reads their API keys or contacts their services.
import type { Deps } from "../deps.js";
import type { EvidenceItem } from "../types.js";

export async function lookupIntel(_url: string, _deps: Deps): Promise<{ evidence: EvidenceItem[]; notes: string[] }> {
  return { evidence: [], notes: ["Threat-intel lookups are not part of the Claude Code plugin."] };
}
