import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { pool, initDb, getOrCreateUser } from "./db.js";
import { registerTools } from "./tools.js";

const TEST_EMAIL = "test-calendar@__test__.local";

type ToolResult = { content: unknown[]; isError?: boolean };

async function makeClient() {
  const user = await getOrCreateUser(TEST_EMAIL);
  const server = new McpServer({ name: "personal.calendar", version: "1.0.0" });
  registerTools(server, user);

  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return client;
}

function parse(result: ToolResult) {
  const text = (result.content[0] as { type: "text"; text: string }).text;
  return JSON.parse(text);
}

function call(client: Client, name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args }) as Promise<ToolResult>;
}

let eventId: number;

before(async () => {
  await initDb();
  const res = await pool.query("SELECT id FROM personal.users WHERE email=$1", [TEST_EMAIL]);
  if (res.rows[0]) {
    await pool.query("DELETE FROM personal.events WHERE user_id=$1", [res.rows[0].id]);
  }
});

after(async () => {
  const res = await pool.query("SELECT id FROM personal.users WHERE email=$1", [TEST_EMAIL]);
  if (res.rows[0]) {
    await pool.query("DELETE FROM personal.events WHERE user_id=$1", [res.rows[0].id]);
    await pool.query("DELETE FROM personal.users WHERE id=$1",       [res.rows[0].id]);
  }
  await pool.end();
});

test("event_create — создаёт событие и возвращает его", async () => {
  const client = await makeClient();

  const event = parse(await call(client, "event_create", {
    title: "Встреча с командой",
    start_at: "2026-06-01T10:00:00Z",
    end_at:   "2026-06-01T11:00:00Z",
    description: "Еженедельный синк",
    location: "Переговорная А",
  }));

  assert.equal(event.title, "Встреча с командой");
  assert.equal(event.location, "Переговорная А");
  assert.equal(event.all_day, false);
  assert.ok(event.id > 0);
  eventId = event.id;
});

test("event_list — возвращает созданное событие в диапазоне", async () => {
  const client = await makeClient();

  const events = parse(await call(client, "event_list", {
    from: "2026-06-01",
    to:   "2026-06-02",
  }));

  assert.ok(Array.isArray(events));
  const found = events.find((e: { title: string }) => e.title === "Встреча с командой");
  assert.ok(found, "событие должно быть в списке");
});

test("event_list — не возвращает событие вне диапазона", async () => {
  const client = await makeClient();

  const events = parse(await call(client, "event_list", {
    from: "2026-07-01",
    to:   "2026-07-31",
  }));

  assert.ok(Array.isArray(events));
  assert.equal(events.find((e: { title: string }) => e.title === "Встреча с командой"), undefined);
});

test("event_update — меняет заголовок и location", async () => {
  const client = await makeClient();

  const updated = parse(await call(client, "event_update", {
    id:       eventId,
    title:    "Встреча с командой (обновлено)",
    location: "Переговорная Б",
  }));

  assert.equal(updated.title, "Встреча с командой (обновлено)");
  assert.equal(updated.location, "Переговорная Б");
  assert.equal(updated.id, eventId);
});

test("event_delete — удаляет событие", async () => {
  const client = await makeClient();

  const deleted = parse(await call(client, "event_delete", { id: eventId }));
  assert.equal(deleted.deleted, eventId);

  // событие исчезло из списка
  const events = parse(await call(client, "event_list", {
    from: "2026-06-01",
    to:   "2026-06-02",
  }));
  assert.equal(events.find((e: { id: number }) => e.id === eventId), undefined);
});

test("event_delete — ошибка на несуществующий id", async () => {
  const client = await makeClient();

  const result = await call(client, "event_delete", { id: 999999 });
  assert.equal(result.isError, true);
  const text = (result.content[0] as { text: string }).text;
  assert.ok(text.startsWith("Error:"));
});
