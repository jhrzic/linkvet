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
      description: "Check a URL, GitHub repository, npm or PyPI package, or install command. A finished check returns a 0-100 risk score, a legit / suspicious / BS verdict, and evidence. When a YouTube or TikTok metadata host resolves to a non-public address, that address is not fetched. The result is inconclusive (conclusion: inconclusive) unless a high-risk finding is already present. Does not execute, install, or clone the target.",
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

/**
 * Serves MCP over stdio. Resolves when the transport closes, so the CLI does not call process.exit while serving.
 * On stdin EOF the process ends when its event loop drains.
 */
export async function startMcp(deps: Partial<Deps> = {}): Promise<void> {
  const server = createMcpServer(deps);
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = () => resolve();
  });
  await server.connect(transport);
  await closed;
}
