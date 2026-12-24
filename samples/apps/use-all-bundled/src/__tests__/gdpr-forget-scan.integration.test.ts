// GDPR Art. 17 end to end on the full bundled composition: a user leaves data through the
// real HTTP surface, asks for deletion, the operator forget run executes, and afterwards every
// table of the database and the file storage are scanned for the user's email and name.
// The search index is not scanned: this sample configures no search index (the dev stack's
// adapter is never configured for any tenant), so nothing would be indexed to find.

import { expect, test } from "bun:test";
import {
  UserDataRightsHandlers,
  updateUserLifecycle,
} from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { seedTenant } from "@cosmicdrift/kumiko-dev-server/testing";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { devAppForSuite, signedInHeaders, sqlRows } from "./app-stage";

const stack = devAppForSuite();
const newMarker = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 8)}`;

/** Every table with a row that contains `marker` in plaintext. */
async function tablesWith(marker: string): Promise<string[]> {
  const tables = await sqlRows<{ name: string }>(
    stack(),
    `SELECT format('%I.%I', table_schema, table_name) AS name FROM information_schema.tables
      WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
  );
  const hits: string[] = [];
  for (const { name } of tables) {
    const sql = `SELECT 1 FROM ${name} t WHERE t::text ILIKE $1 LIMIT 1`;
    if ((await sqlRows(stack(), sql, [`%${marker}%`])).length > 0) hits.push(name);
  }
  return hits;
}

/** Every stored file with `marker` in its key or content. */
async function filesWith(marker: string, tenantId: TenantId): Promise<string[]> {
  const provider = await stack().context._fileProviderResolver?.(tenantId);
  if (!provider) throw new Error("no file provider on the dev stack");
  const hits: string[] = [];
  for (const key of await provider.list("")) {
    const content = new TextDecoder().decode(await provider.read(key));
    if (`${key} ${content}`.toLowerCase().includes(marker)) hits.push(key);
  }
  return hits;
}

test("after the forget run no table or stored file carries the user's email or name", async () => {
  const { app, db, dispatcher, http } = stack();
  const tenant = await seedTenant(stack(), { persist: true });
  // The storage provider selection is platform-level: only a SystemAdmin may write it.
  const operator = await tenant.addUser([ROLES.SystemAdmin]);
  const storage = { key: "file-foundation:config:provider", value: "inmemory" };
  await http.writeOk("config:write:set", storage, operator.session);

  const marker = newMarker("quaxford");
  const email = `zebulon.${marker}@example.test`;
  const displayName = `Zebulon ${marker}`;
  const { session, password } = await tenant.addUser([ROLES.TenantAdmin], { email, displayName });

  const body = new FormData();
  const resume = `Lebenslauf ${displayName} <${email}>`;
  body.append("file", new File([resume], `cv-${marker}.txt`, { type: "text/plain" }));
  const headers = await signedInHeaders(stack(), { email, password });
  const upload = await app.request("/api/files", { method: "POST", body, headers });
  expect([upload.status, await upload.text()]).toEqual([201, expect.any(String)]);

  const note = await http.writeOk<{ id: string }>(
    "notes-demo:write:note:create",
    { title: "Rückruf-Notiz" },
    session,
  );
  const history = { entityType: "note", entityId: note.id, body: `An ${displayName}, ${email}` };
  await http.writeOk("notes-history:write:add-note", history, session);
  const values = { name: displayName, email };
  const draft = { draftKey: "profile-step", values, stepIndex: 0 };
  await http.writeOk("form-draft:write:save", draft, session);
  await http.writeOk("user-data-rights:write:request-export", {}, session);

  // Positive control: the draft row exists and its blob is stored as ciphertext, so the
  // marker cannot show up in any table unless something writes it in plaintext.
  const drafts = await sqlRows(
    stack(),
    `SELECT "draft"::text AS draft FROM "read_form_drafts" WHERE "draft_key" = 'profile-step'`,
  );
  expect(drafts).toEqual([{ draft: expect.stringMatching(/^"kumiko-pii:/) }]);
  expect(await filesWith(marker, tenant.id)).not.toEqual([]);

  // Scanner control: a plaintext value in a non-personal field must be found by the table scanner,
  // otherwise "no findings" after the forget run would prove nothing.
  const control = newMarker("ctrlquax");
  const controlNote = { title: `Kontrolle ${control}` };
  await http.writeOk("notes-demo:write:note:create", controlNote, tenant.admin.session);
  expect(await tablesWith(control)).toEqual(
    expect.arrayContaining(["public.read_demo_notes", "public.kumiko_events"]),
  );

  await http.writeOk("user-data-rights:write:request-deletion", {}, session);
  // No tenant profile can shorten the grace period below its 7-day floor, so the window is
  // closed through the lifecycle write the handlers use instead of an override.
  await updateUserLifecycle(db, session.id, {
    gracePeriodEnd: getTemporal().Now.instant().subtract({ minutes: 1 }),
  });
  const system = createSystemUser(SYSTEM_TENANT_ID);
  expect(await dispatcher.write(UserDataRightsHandlers.runForgetCleanup, {}, system)).toMatchObject(
    { isSuccess: true, data: { processedUserIds: [session.id], errorCount: 0 } },
  );

  expect(await tablesWith(marker)).toEqual([]);
  expect(await filesWith(marker, tenant.id)).toEqual([]);
});
