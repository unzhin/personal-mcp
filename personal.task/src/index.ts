import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { initDb, getOrCreateUser, type User } from "./db.js";
import { registerTools } from "./tools.js";

const PORT = Number(process.env.PORT ?? 3456);

export function buildServer(user: User): McpServer {
  const server = new McpServer({ name: "personal.task", version: "1.0.0" });
  registerTools(server, user);
  return server;
}

async function main() {
  await initDb();
  console.log("personal.task: schema ready");

  const app = express();
  app.use(express.json());

  const sessions = new Map<string, SSEServerTransport>();

  app.get("/sse", async (req, res) => {
    const email = (req.query.email as string | undefined)?.trim();
    if (!email) { res.status(400).send("?email= required"); return; }

    const user = await getOrCreateUser(email);
    const transport = new SSEServerTransport("/message", res);
    sessions.set(transport.sessionId, transport);
    console.log(`[+] ${email} (${transport.sessionId})`);

    res.on("close", () => {
      sessions.delete(transport.sessionId);
      console.log(`[-] ${email} (${transport.sessionId})`);
    });

    await buildServer(user).connect(transport);
  });

  app.post("/message", async (req, res) => {
    const id = req.query.sessionId as string;
    const transport = sessions.get(id);
    if (!transport) { res.status(404).json({ error: "session not found" }); return; }
    await transport.handlePostMessage(req, res, req.body);
  });

  app.get("/health", (_req, res) => res.json({ ok: true, service: "personal.task" }));

  app.listen(PORT, () => console.log(`personal.task  →  http://localhost:${PORT}/sse?email=<you>`));
}

// Only start the HTTP server when run directly, not when imported by tests
import { fileURLToPath } from "url";
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
