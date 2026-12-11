import { McpServer } from "../vendor/@modelcontextprotocol/sdk/dist/esm/server/mcp.js";
import { StdioServerTransport } from "../vendor/@modelcontextprotocol/sdk/dist/esm/server/stdio.js";
import { z } from "../vendor/zod/index.js";
import { PRODUCT_NAME } from "./brand.js";
import { checkLink } from "./engine.js";
import { errorMessage } from "./errors.js";
import { VERSION } from "./version.js";
export function createMcpServer(deps = {}) {
    const server = new McpServer({ name: PRODUCT_NAME, version: VERSION });
    server.registerTool("check_link", {
        title: "Check a link",
        description: "Check a URL, GitHub repository, npm or PyPI package, or install command. A finished check returns a 0-100 risk score, a legit / suspicious / BS verdict, and evidence. When a YouTube or TikTok metadata host resolves to a non-public address, that address is not fetched. The result is inconclusive (conclusion: inconclusive) unless a high-risk finding is already present. Does not execute, install, or clone the target.",
        inputSchema: {
            link: z.string().min(1).describe("URL, GitHub repo, npm/pip install command, or curl | bash command"),
        },
    }, async ({ link }) => {
        try {
            const report = await checkLink(link, deps);
            return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
        }
        catch (err) {
            return { content: [{ type: "text", text: errorMessage(err) }], isError: true };
        }
    });
    return server;
}
/**
 * Serves MCP over stdio. Resolves when the transport closes, so the CLI does not call process.exit while serving.
 * On stdin EOF the process ends when its event loop drains.
 */
export async function startMcp(deps = {}) {
    const server = createMcpServer(deps);
    const transport = new StdioServerTransport();
    const closed = new Promise((resolve) => {
        server.server.onclose = () => resolve();
    });
    await server.connect(transport);
    await closed;
}
