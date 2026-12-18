import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { loadTenantNames } from "../../delivery/index.ts";
import { tenantTable } from "../../tenant/index.ts";
import { broadcastDb } from "../store.ts";
import { operator } from "./shared.ts";

export const tenantOptionsQuery = defineQueryHandler({
  name: "tenant-options",
  schema: z.object({}),
  access: operator,
  agent: { expose: false },
  description: "Lists the tenants to pick from when a broadcast goes to chosen ones only.",
  systemScope: true,
  handler: async (_query, ctx) => {
    const db = broadcastDb(ctx);
    const all = await selectMany<{ readonly id: string }>(db, tenantTable, {}, { fields: ["id"] });
    const tenants = await loadTenantNames(
      db,
      all.map((t) => t.id).filter((id) => id !== SYSTEM_TENANT_ID),
    );
    return {
      rows: [...tenants]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  },
});
