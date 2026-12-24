// Authorization matrix over every handler and httpRoute that the use-all-bundled dev
// composition registers, booted with real sessions (runDevApp) and the screenshot seed
// as victim data in the dev tenant. Three callers per operation: anonymous aimed at the
// victim tenant via X-Tenant, the lowest role (Member) of a tenant, and the TenantAdmin
// of a second tenant carrying the victim's ids.
// The access gate runs before payload validation, so an empty payload that comes back
// 400 proves the caller passed the gate.

import { describe, expect, test } from "bun:test";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { ANONYMOUS_ROLE, hasAccess, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { flushEscapeHatchAudits } from "@cosmicdrift/kumiko-framework/pipeline";
import type { InProcessSeededTenant } from "@cosmicdrift/kumiko-testing";
import { DEV_TENANT_ID } from "../app/auth-constants";
import { devAppForSuite, rowsOfTenant, signedInHeaders, sqlRows } from "./app-stage";

// The daily jobs change tenant rows. Half a day away they never run between two row snapshots.
const farFromNow = String((new Date().getUTCHours() + 12) % 24).padStart(2, "0");
const stack = devAppForSuite({
  withDemoData: true,
  env: { KUMIKO_MAINTENANCE_WINDOW: `${farFromNow}:00` },
});

type Kind = "write" | "query" | "stream";
type Caller = { label: string; user?: SessionUser };
const ANONYMOUS: Caller = { label: "anonymous" };
const WHO_AM_I = "tenant:query:me";

const MIDDLEWARE_REJECT_CODES = new Set([
  "missing_token",
  "invalid_token",
  "ambiguous_auth",
  "session_invalid",
  "tenant_required",
  "tenant_not_found",
  "tenant_mismatch",
  "invalid_tenant_format",
  "tenant_unavailable",
]);

// Session-ending handlers run last per caller: a successful logout with an empty payload,
// a self-restriction or a tenant admin requesting the destruction of its own tenant would
// otherwise turn every later call of that caller into a 401.
const endsOwnSession = ({ name }: { name: string }): boolean =>
  /logout|revoke-all|session:revoke|restrict-account|request-deletion$|request-destruction$/.test(
    name,
  );

function errorCode(text: string): string {
  try {
    const body: { error?: { code?: string } } | null = JSON.parse(text);
    return body?.error?.code ?? "";
  } catch {
    return "";
  }
}

function outcomeOfGate(status: number, code: string) {
  if ([401, 403, 404].includes(status)) return "denied";
  if (status === 400 && MIDDLEWARE_REJECT_CODES.has(code)) return "denied";
  return status === 429 || status >= 500 ? "inconclusive" : "passed";
}

async function call(kind: Kind, type: string, payload: unknown, caller: Caller, tenant?: string) {
  const { http } = stack();
  const { user } = caller;
  const headers: Record<string, string> = tenant ? { "X-Tenant": tenant } : {};
  const response = user
    ? await http[kind === "write" ? "write" : "query"](type, payload, user)
    : await http.raw("POST", `/api/${kind}`, { type, payload }, headers);
  const { status } = response;
  if (kind === "stream") await response.body?.cancel();
  const text = kind === "stream" ? "" : await response.text();
  const code = errorCode(text);
  const summary = `${caller.label} ${type} -> ${status} ${text.slice(0, 160)}`;
  return { status, text, code, gate: outcomeOfGate(status, code), summary };
}

function allHandlers() {
  const { registry } = stack();
  const byKind = {
    write: registry.getAllWriteHandlers(),
    query: registry.getAllQueryHandlers(),
    stream: registry.getAllStreamHandlers(),
  };
  const kinds: Kind[] = ["write", "query", "stream"];
  return kinds.flatMap((kind) =>
    [...byKind[kind]].map(([name, { access }]) => ({ kind, name, access })),
  );
}

// The probes of this file are independent requests; running them one after the other made the
// victim-row test last several seconds locally and past the test timeout on a slow CI runner.
const PROBE_CONCURRENCY = 8;
async function forEachConcurrent<T>(items: readonly T[], run: (item: T) => Promise<void>) {
  for (let start = 0; start < items.length; start += PROBE_CONCURRENCY) {
    await Promise.all(items.slice(start, start + PROBE_CONCURRENCY).map(run));
  }
}

/** Every row of the victim tenant, by table. */
async function victimRows() {
  const tables = await sqlRows<{ name: string }>(
    stack(),
    `SELECT DISTINCT c.table_name AS name FROM information_schema.columns c
       JOIN information_schema.columns i
         ON i.table_schema = c.table_schema AND i.table_name = c.table_name AND i.column_name = 'id'
      WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id'`,
  );
  const names = tables.map(({ name }) => name);
  return rowsOfTenant(stack(), names, DEV_TENANT_ID);
}

const newTenant = () => seedTenant(stack(), { persist: true, users: 1 });

function memberOf(tenant: InProcessSeededTenant) {
  const [member] = tenant.members;
  if (!member) throw new Error("seedTenant returned no member");
  return member;
}

const RUNS_WITHIN_THE_HOUR = /^(0 )?\*(\/\d+)? \* \* \* \*$/;

// First in the file: a job reports the same raw or cross-tenant access only once an hour, so a
// tick of the clock before this test could hide it.
describe("background runs without work", () => {
  test("a frequent run per tenant changes no row of a tenant that has nothing to do", async () => {
    const { jobRunner, registry } = stack();
    if (!jobRunner) throw new Error("the dev server has no job runner");
    const jobNames = [...registry.getAllJobs()]
      .filter(([, { perTenant, trigger }]) => {
        return perTenant && "cron" in trigger && RUNS_WITHIN_THE_HOUR.test(trigger.cron);
      })
      .map(([name]) => name);
    expect(jobNames).toContain("delivery:job:collected-mail");
    const settled = async (): Promise<void> => {
      while ((await jobRunner.countPendingJobs()) > 0) await Bun.sleep(25);
      await flushEscapeHatchAudits();
    };
    await settled();
    for (const job of jobNames) {
      const rows = await victimRows();
      await jobRunner.dispatch(job);
      await settled();
      expect({ job, rows: await victimRows() }).toEqual({ job, rows });
    }
  });
});

describe("authorization matrix over all bundled handlers", () => {
  test("no caller passes an access gate its roles do not satisfy", async () => {
    const callers: Caller[] = [
      ANONYMOUS,
      { label: "member", user: memberOf(await newTenant()).session },
      { label: "foreign-admin", user: (await newTenant()).admin.session },
    ];
    const handlers = allHandlers();
    const lastHandlers = handlers.filter(endsOwnSession);
    const leaks: string[] = [];
    const inconclusive: string[] = [];
    const aimedAtVictimNotRejected: string[] = [];
    const passed = new Set<string>();
    const sessionLost: string[] = [];

    const probe = async (caller: Caller, { kind, name, access }: (typeof handlers)[number]) => {
      if (kind === "stream" && caller.user) return;
      const { gate, code, summary } = await call(kind, name, {}, caller);
      const allowed = hasAccess({ roles: caller.user?.roles ?? [ANONYMOUS_ROLE] }, access);
      if (gate === "passed") passed.add(caller.label);
      if (gate === "passed" && !allowed) leaks.push(summary);
      if (gate === "inconclusive") inconclusive.push(summary);
      if (code === "session_invalid") sessionLost.push(summary);
      if (caller.user || kind === "stream") return;
      const aimed = await call(kind, name, {}, caller, DEV_TENANT_ID);
      if (aimed.code !== "tenant_mismatch") aimedAtVictimNotRejected.push(aimed.summary);
    };
    for (const caller of callers) {
      for (const handler of handlers) if (!endsOwnSession(handler)) await probe(caller, handler);
      if (caller.user) {
        const { status } = await call("query", WHO_AM_I, {}, caller);
        const lostSoFar = sessionLost.filter((line) => line.startsWith(caller.label));
        expect({ status, lostSoFar }).toEqual({ status: 200, lostSoFar: [] });
      }
      for (const handler of lastHandlers) await probe(caller, handler);
    }

    // Without a handler each caller does reach, its column would prove nothing.
    expect([...passed]).toEqual(callers.map(({ label }) => label));
    expect(inconclusive).toEqual([]);
    expect(aimedAtVictimNotRejected).toEqual([]);
    expect(leaks).toEqual([]);
  });

  test("foreign tenant admin and anonymous never see or touch a victim row by id", async () => {
    const before = await victimRows();
    // Only uuid ids are unguessable references; bigint sequence ids would match any digit.
    const victimIds = Object.values(before)
      .flat()
      .map((row) => String(row["id"]))
      .filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id));
    expect(victimIds.length).toBeGreaterThan(10);

    const foreign: Caller = { label: "foreign-admin", user: (await newTenant()).admin.session };
    expect((await call("query", WHO_AM_I, {}, foreign)).status).toBe(200);
    const leaks: string[] = [];
    const query = async (name: string, payload: unknown, caller: Caller) => {
      const { status, text, summary } = await call("query", name, payload, caller);
      const leaked = status < 300 && victimIds.find((id) => text.includes(id));
      if (leaked) leaks.push(`${leaked} ${JSON.stringify(payload)} ${summary}`);
    };

    const queries = [...stack().registry.getAllQueryHandlers().keys()];
    await forEachConcurrent(queries, async (name) => {
      await query(name, {}, foreign);
      await query(name, { tenantId: DEV_TENANT_ID }, foreign);
      await query(name, {}, ANONYMOUS);
    });

    const detailQueries = queries.filter((name) => name.endsWith(":detail"));
    const writes = [...stack().registry.getAllWriteHandlers().keys()];
    const mutatingWrites = writes.filter((name) => /:(update|delete|restore)$/.test(name));
    await forEachConcurrent(victimIds, async (id) => {
      for (const name of detailQueries) await query(name, { id }, foreign);
      for (const name of mutatingWrites) {
        const real = await call("write", name, { id, version: 1 }, foreign);
        if (real.status >= 300) continue;
        // A 2xx that a random id also gets is an idempotent no-op; the victim snapshot below
        // catches the case where such a call still changed a victim row.
        const random = { id: crypto.randomUUID(), version: 1 };
        const fake = await call("write", name, random, foreign);
        if (fake.status >= 300) leaks.push(`${id} ${real.summary}`);
      }
    });
    expect(await victimRows()).toEqual(before);
    expect(leaks).toEqual([]);
  });

  test("feature httpRoutes: session routes reject anonymous callers", async () => {
    const { app, registry } = stack();
    const routes = [...registry.features.values()].flatMap((it) => Object.values(it.httpRoutes));
    expect(routes).not.toEqual([]);
    for (const { method, path } of routes.filter(({ anonymous }) => !anonymous)) {
      const target = path.replace(/:[A-Za-z]+/g, crypto.randomUUID());
      const response = await app.request(target, { method });
      await response.body?.cancel();
      expect(`${method} ${path} -> ${response.status}`).toMatch(/-> 40[13]$/);
    }
  });
});

describe("live signals inside one tenant", () => {
  async function openSse(account: { email: string; password: string }) {
    const headers = await signedInHeaders(stack(), account);
    const sse = await stack().app.request("/api/sse", { headers });
    expect(sse.status).toBe(200);
    const reader = sse.body?.getReader();
    if (!reader) throw new Error("SSE response has no body");
    const decoder = new TextDecoder();
    let received = "";
    const readUntil = async (marker: string): Promise<void> => {
      while (!received.includes(marker)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`SSE stream ended before ${marker}`);
        received += decoder.decode(value, { stream: true });
      }
    };
    await readUntil("event: ping");
    const frames = () =>
      received.split("\n\n").flatMap((block) => {
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        return event && data && event !== "ping" ? [{ event, data }] : [];
      });
    return { readUntil, frames, close: () => reader.cancel() };
  }

  // The stream ends the activity with a config-value change: a role that reads config
  // values must receive it, so reaching it proves everything before it was already filtered.
  // Only a frame that carries its row may come later, and rows go to roles that read every row.
  // The storage provider selection is platform-level, so a SystemAdmin of the tenant writes it.
  async function adminActivityEndingInReadableSignal(tenant: InProcessSeededTenant): Promise<void> {
    const { http } = stack();
    const operator = await tenant.addUser([ROLES.SystemAdmin]);
    await http.write("user-data-rights:write:request-export", {}, tenant.admin.session);
    const tag = { name: `sentinel-${crypto.randomUUID()}` };
    await http.writeOk("tags:write:tag:create", tag, tenant.admin.session);
    const storage = { key: "file-foundation:config:provider", value: "inmemory" };
    await http.writeOk("config:write:set", storage, operator.session);
  }

  // GET /api/sse fans every entity event of the tenant out to every member with id and
  // version. A member must not learn ids of rows from entities no query lets it read.
  test("a member's SSE stream carries no row ids of entities its role cannot read", async () => {
    const tenant = await newTenant();
    const member = memberOf(tenant);
    const stream = await openSse(member);
    await adminActivityEndingInReadableSignal(tenant);
    await stream.readUntil("event: config-value");
    await stream.close();

    const { registry } = stack();
    const readableEntities = [...registry.getAllQueryHandlers()]
      .filter(([, { access }]) => hasAccess({ roles: member.session.roles }, access))
      .map(([name]) => registry.getHandlerEntity(name));
    const unreadable = stream
      .frames()
      .filter(({ event, data }) => !readableEntities.includes(event) && data.includes('"id"'));
    expect(unreadable).toEqual([]);
  });

  test("an admin's SSE stream still carries the signals of entities its role can read", async () => {
    const tenant = await newTenant();
    const stream = await openSse(tenant.admin);
    await adminActivityEndingInReadableSignal(tenant);
    // A frame that carries its row waits for the load, so frames of other entities may overtake it.
    await stream.readUntil("event: config-value");
    await stream.readUntil("event: tag");
    await stream.close();
    expect(stream.frames().map(({ event }) => event)).toContain("tag");
  });
});
