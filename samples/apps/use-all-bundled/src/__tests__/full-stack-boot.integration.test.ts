// boot.test.ts stops before the database. This boots every bundled feature against real
// Postgres and Redis, schema included, and drives one HTTP round trip.

import { expect, test } from "bun:test";
import { createTemplateResolverApi } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createKumikoServer } from "@cosmicdrift/kumiko-dev-server";
import { composedAppFeatures, sqlRows } from "./app-stage";

test("every bundled feature boots against real Postgres + Redis, tables applied", async () => {
  const server = await createKumikoServer({
    features: [...composedAppFeatures()],
    // legal-pages' boot gate resolves text blocks through ctx.templateResolver;
    // the app wires it in app/server.ts and this test boots without that file.
    extraContext: ({ db, registry }) => ({
      templateResolver: createTemplateResolverApi(db, registry),
    }),
    port: 0,
    installSignalHandlers: false,
  });
  try {
    expect((await server.fetch(new Request("http://test/"))).status).toBe(200);
    // audit has no table of its own: the event store is the trail.
    const [probe] = await sqlRows(
      server.stack,
      `SELECT to_regclass('public.store_job_runs') IS NOT NULL AS "jobs",
         to_regclass('public.store_delivery_attempts') IS NOT NULL AS "delivery",
         to_regclass('public.read_tenants') IS NOT NULL AS "tenant"`,
    );
    expect(probe).toEqual({ jobs: true, delivery: true, tenant: true });
  } finally {
    await server.stop();
  }
}, 120_000);
