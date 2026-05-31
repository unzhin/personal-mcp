import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { pool, type User } from "./db.js";

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function err(msg: string) {
  return { content: [{ type: "text" as const, text: `Error: ${msg}` }], isError: true };
}

export function registerTools(server: McpServer, user: User): void {
  server.tool(
    "task_create",
    "Create a new task",
    {
      title:       z.string().describe("Task title"),
      description: z.string().optional(),
      priority:    z.enum(["low", "normal", "high"]).optional().default("normal"),
      due_date:    z.string().optional().describe("ISO 8601 datetime"),
      tags:        z.array(z.string()).optional().default([]),
    },
    async ({ title, description, priority, due_date, tags }) => {
      const res = await pool.query(
        `INSERT INTO personal.tasks (user_id, title, description, priority, due_date, tags)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [user.id, title, description ?? null, priority, due_date ?? null, tags]
      );
      return ok(res.rows[0]);
    }
  );

  server.tool(
    "task_list",
    "List tasks with optional filters",
    {
      status:     z.enum(["todo", "in_progress", "done", "cancelled", "all"]).optional().default("all"),
      priority:   z.enum(["low", "normal", "high", "all"]).optional().default("all"),
      tags:       z.array(z.string()).optional().describe("Filter by any of these tags"),
      due_before: z.string().optional().describe("ISO 8601 date upper bound for due_date"),
      search:     z.string().optional().describe("Substring search in title/description"),
    },
    async ({ status, priority, tags, due_before, search }) => {
      const where: string[] = ["user_id = $1"];
      const params: unknown[] = [user.id];
      let i = 2;

      if (status !== "all")  { where.push(`status = $${i++}`);    params.push(status); }
      if (priority !== "all"){ where.push(`priority = $${i++}`);   params.push(priority); }
      if (tags?.length)      { where.push(`tags && $${i++}`);      params.push(tags); }
      if (due_before)        { where.push(`due_date <= $${i++}`);  params.push(due_before); }
      if (search)            { where.push(`(title ILIKE $${i} OR description ILIKE $${i})`); params.push(`%${search}%`); i++; }

      const res = await pool.query(
        `SELECT * FROM personal.tasks WHERE ${where.join(" AND ")}
         ORDER BY due_date NULLS LAST, created_at DESC`,
        params
      );
      return ok(res.rows);
    }
  );

  server.tool(
    "task_update",
    "Update fields of an existing task",
    {
      id:          z.number().int(),
      title:       z.string().optional(),
      description: z.string().optional(),
      status:      z.enum(["todo", "in_progress", "done", "cancelled"]).optional(),
      priority:    z.enum(["low", "normal", "high"]).optional(),
      due_date:    z.string().nullable().optional().describe("ISO 8601 or null to clear"),
      tags:        z.array(z.string()).optional(),
    },
    async ({ id, ...fields }) => {
      const sets: string[] = ["updated_at = NOW()"];
      const params: unknown[] = [user.id, id];
      let i = 3;
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) { sets.push(`${k} = $${i++}`); params.push(v); }
      }
      const res = await pool.query(
        `UPDATE personal.tasks SET ${sets.join(", ")} WHERE user_id=$1 AND id=$2 RETURNING *`,
        params
      );
      if (!res.rowCount) return err(`Task ${id} not found`);
      return ok(res.rows[0]);
    }
  );

  server.tool(
    "task_delete",
    "Delete a task permanently",
    { id: z.number().int() },
    async ({ id }) => {
      const res = await pool.query(
        `DELETE FROM personal.tasks WHERE user_id=$1 AND id=$2`,
        [user.id, id]
      );
      if (!res.rowCount) return err(`Task ${id} not found`);
      return ok({ deleted: id });
    }
  );
}
