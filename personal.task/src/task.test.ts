import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { pool, initDb, getOrCreateUser } from "./db.js";
import { registerTools } from "./tools.js";

const TEST_EMAIL = "test-tasks@__test__.local";

async function makeClient() {
  const user = await getOrCreateUser(TEST_EMAIL);
  const server = new McpServer({ name: "personal.task", version: "1.0.0" });
  registerTools(server, user);

  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return client;
}

type ToolResult = { content: unknown[]; isError?: boolean };

function parse(result: ToolResult) {
  const text = (result.content[0] as { type: "text"; text: string }).text;
  return JSON.parse(text);
}

function call(client: Client, name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args }) as Promise<ToolResult>;
}

let taskId: number;

before(async () => {
  await initDb();
  const res = await pool.query("SELECT id FROM personal.users WHERE email=$1", [TEST_EMAIL]);
  if (res.rows[0]) {
    await pool.query("DELETE FROM personal.tasks WHERE user_id=$1", [res.rows[0].id]);
  }
});

after(async () => {
  const res = await pool.query("SELECT id FROM personal.users WHERE email=$1", [TEST_EMAIL]);
  if (res.rows[0]) {
    await pool.query("DELETE FROM personal.tasks WHERE user_id=$1", [res.rows[0].id]);
    await pool.query("DELETE FROM personal.users WHERE id=$1",      [res.rows[0].id]);
  }
  await pool.end();
});

test("task_create — создаёт задачу и возвращает её", async () => {
  const client = await makeClient();

  const task = parse(await call(client, "task_create", {
    title: "Купить продукты",
    description: "Молоко, яйца, хлеб",
    priority: "high",
    tags: ["личное", "покупки"],
  }));

  assert.equal(task.title, "Купить продукты");
  assert.equal(task.priority, "high");
  assert.equal(task.status, "todo");
  assert.deepEqual(task.tags, ["личное", "покупки"]);
  assert.ok(task.id > 0);
  taskId = task.id;
});

test("task_list — возвращает созданную задачу", async () => {
  const client = await makeClient();

  const tasks = parse(await call(client, "task_list", { status: "all" }));

  assert.ok(Array.isArray(tasks));
  const found = tasks.find((t: { title: string }) => t.title === "Купить продукты");
  assert.ok(found, "задача должна быть в списке");
});

test("task_list — фильтр по статусу: done не содержит todo-задачу", async () => {
  const client = await makeClient();

  const tasks = parse(await call(client, "task_list", { status: "done" }));

  assert.ok(Array.isArray(tasks));
  assert.ok(tasks.every((t: { status: string }) => t.status === "done"));
  assert.equal(tasks.find((t: { title: string }) => t.title === "Купить продукты"), undefined);
});

test("task_update — меняет заголовок и статус", async () => {
  const client = await makeClient();

  const updated = parse(await call(client, "task_update", {
    id: taskId,
    title: "Купить продукты (обновлено)",
    status: "in_progress",
  }));

  assert.equal(updated.title, "Купить продукты (обновлено)");
  assert.equal(updated.status, "in_progress");
  assert.equal(updated.id, taskId);
});

test("task_delete — удаляет задачу", async () => {
  const client = await makeClient();

  const deleted = parse(await call(client, "task_delete", { id: taskId }));
  assert.equal(deleted.deleted, taskId);

  // задача пропала из списка
  const tasks = parse(await call(client, "task_list", { status: "all" }));
  assert.equal(tasks.find((t: { id: number }) => t.id === taskId), undefined);
});

test("task_delete — ошибка на несуществующий id", async () => {
  const client = await makeClient();

  const result = await call(client, "task_delete", { id: 999999 });
  assert.equal(result.isError, true);
  const text = (result.content[0] as { text: string }).text;
  assert.ok(text.startsWith("Error:"));
});
