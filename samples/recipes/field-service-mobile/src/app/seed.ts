import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { Qn } from "../constants.ts";
import { FIELD_SERVICE_TENANT_ID } from "./constants.ts";
import { seedFieldService } from "./seed-data.ts";

const ADMIN: SessionUser = {
  ...TestUsers.admin,
  tenantId: FIELD_SERVICE_TENANT_ID,
  roles: ["Admin", "TenantAdmin"],
};

export const seedFieldServiceDemo: SeedFn = async (stack) => {
  const existing = await stack.http.queryOk<{ rows: readonly unknown[] }>(
    Qn.workOrderBoard,
    { limit: 1 },
    ADMIN,
  );
  if (existing.rows.length > 0) return;
  await seedFieldService((qn, payload) => stack.http.writeOk<{ id: string }>(qn, payload, ADMIN));
};
