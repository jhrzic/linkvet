import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { PRODUCT_NAME } from "./brand.js";
import type { Deps } from "./deps.js";
import { checkLink } from "./engine.js";
import { errorMessage } from "./errors.js";
import { VERSION } from "./version.js";

export function createMcpServer(deps: Partial<Deps> = {}): McpServer {
  const server = new McpServer({ name: PRODUCT_NAME, version: VERSION });
  server.registerTool(
    "check_link",
    {
      title: "Check a link",
      description: "Check a URL, GitHub repository, npm or PyPI package, or install command. Returns a 0-100 risk score, a legit / suspicious / BS score verdict, a separate conclusion (pass, caution, block, or inconclusive), coverage, and evidence. An incomplete check is inconclusive rather than a clean result. Does not execute, install, or clone the target.",
      inputSchema: {
        link: z.string().min(1).describe("URL, GitHub repo, npm/pip install command, or curl | bash command"),
      },
    },
    async ({ link }) => {
      try {
        const report = await checkLink(link, deps);
        return { content: [{ type: "text" as const, text: JSON.stringify(report, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text" as const, text: errorMessage(err) }], isError: true };
      }
    },
  );
  return server;
}

export async function startMcp(deps: Partial<Deps> = {}): Promise<void> {
  const server = createMcpServer(deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
