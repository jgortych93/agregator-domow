import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { httpApi } from "./api.ts";
import { createMcpServer } from "./server.ts";

// stdout należy do protokołu MCP; komunikaty tylko na stderr
serveStdio(() => createMcpServer(httpApi(process.env.AGG_URL)), { onerror: (e) => console.error(e) });
