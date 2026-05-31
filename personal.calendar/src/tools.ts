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
    "event_create",
    "Create a calendar event",
    {
      title:       z.string(),
      start_at:    z.string().describe("ISO 8601 datetime"),
      end_at:      z.string().describe("ISO 8601 datetime"),
      description: z.string().optional(),
      location:    z.string().optional(),
      all_day:     z.boolean().optional().default(false),
    },
    async ({ title, start_at, end_at, description, location, all_day }) => {
      const res = await pool.query(
        `INSERT INTO personal.events (user_id, title, start_at, end_at, description, location, all_day)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [user.id, title, start_at, end_at, description ?? null, location ?? null, all_day]
      );
      return ok(res.rows[0]);
    }
  );

  server.tool(
    "event_list",
    "List calendar events in a date range",
    {
      from: z.string().optional().describe("ISO 8601 start (default: today)"),
      to:   z.string().optional().describe("ISO 8601 end (default: +30 days)"),
    },
    async ({ from, to }) => {
      const fromDate = from ?? new Date().toISOString().slice(0, 10);
      const toDate   = to   ?? new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
      const res = await pool.query(
        `SELECT * FROM personal.events
         WHERE user_id=$1 AND start_at >= $2 AND start_at < $3
         ORDER BY start_at`,
        [user.id, fromDate, toDate]
      );
      return ok(res.rows);
    }
  );

  server.tool(
    "event_update",
    "Update an existing calendar event",
    {
      id:          z.number().int(),
      title:       z.string().optional(),
      start_at:    z.string().optional(),
      end_at:      z.string().optional(),
      description: z.string().optional(),
      location:    z.string().optional(),
      all_day:     z.boolean().optional(),
    },
    async ({ id, ...fields }) => {
      const sets: string[] = ["updated_at = NOW()"];
      const params: unknown[] = [user.id, id];
      let i = 3;
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) { sets.push(`${k} = $${i++}`); params.push(v); }
      }
      const res = await pool.query(
        `UPDATE personal.events SET ${sets.join(", ")} WHERE user_id=$1 AND id=$2 RETURNING *`,
        params
      );
      if (!res.rowCount) return err(`Event ${id} not found`);
      return ok(res.rows[0]);
    }
  );

  server.tool(
    "event_delete",
    "Delete a calendar event",
    { id: z.number().int() },
    async ({ id }) => {
      const res = await pool.query(
        `DELETE FROM personal.events WHERE user_id=$1 AND id=$2`,
        [user.id, id]
      );
      if (!res.rowCount) return err(`Event ${id} not found`);
      return ok({ deleted: id });
    }
  );
}
