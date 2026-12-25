// @runtime dev
// Seed data for the feature reference screenshots: so the entity lists
// do not render empty and the public legal routes have content. Runs
// after the admin (runDevApp seeds hook), idempotent via the seed helpers.
// Dev-only (imports the dev-only notes feature) — used only by server.ts
// (runDevApp) as the screenshot seed, never in the prod boot.

import { seedPage } from "@cosmicdrift/kumiko-bundled-features/managed-pages/seeding";
import { NotesHistoryHandlers } from "@cosmicdrift/kumiko-bundled-features/notes-history";
import {
  apiTokenEntity,
  apiTokenTable,
} from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import {
  tagAssignmentAggregateId,
  tagAssignmentEntity,
  tagEntity,
} from "@cosmicdrift/kumiko-bundled-features/tags";
import { seedTextBlock } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import {
  tierAssignmentAggregateId,
  tierAssignmentEntity,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";

import {
  createTenantDb,
  type DbConnection,
  fetchOne,
  insertOne,
  upsertOnConflict,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntityExecutor,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ConsumerStatuses,
  eventConsumerStateTable,
  SHARED_INSTANCE_SENTINEL,
} from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ADMIN_EMAIL, BETA_TENANT_ID, DEMO_NOTE_ID, DEV_TENANT_ID } from "./auth-constants";
import { DEADLINE_NEAR_NOTIFICATION, DEADLINE_REMIND_HANDLER } from "./deadline-demo-feature";
import { INVOICE_TOTALS_CONSUMER, OVERDUE_REMINDERS_CONSUMER } from "./invoice-reports-feature";
import { noteEntity } from "./notes-feature";
import { seedPdfDocuments } from "./seed-documents";

// Event-store executors mirror the real handlers (createEntityExecutor pairs the
// projection table + executor), so seeded rows are proper event streams, not
// projection-wiped direct writes. entityName must match the handlers' QNs.
const { executor: tagExecutor } = createEntityExecutor(tagEntity);
const { executor: tagAssignmentExecutor } = createEntityExecutor(tagAssignmentEntity);
const { executor: noteExecutor } = createEntityExecutor(noteEntity);
const { executor: tierAssignmentExecutor } = createEntityExecutor(tierAssignmentEntity);

// Resolves the real dev-admin user (runDevApp's auth.admin, seeded via
// seedAdmin() before options.seeds run) so seeded writes carry a created_by
// the audit-log actor lookup can resolve — TestUsers.systemAdmin has no user
// row / tenant-membership and renders as a blank actor column.
async function resolveAdminUserId(db: DbConnection): Promise<string> {
  const admin = await fetchOne<{ id: string }>(db, userTable, { email: ADMIN_EMAIL });
  if (!admin) {
    throw new Error(
      `seed.ts: no user with email ${ADMIN_EMAIL} — expected runDevApp's auth.admin to be seeded before options.seeds run`,
    );
  }
  return admin.id;
}

// One tier-assignment per platform tenant — cap-overview's tenant-cap-list
// tier column/facet and its per-tier cap limits (cap-overview-caps.ts) are
// both silent without this: no assignment renders as "" (tier column blank,
// DEFAULT_LIMIT for every cap), the tier-engine write-handler pattern this
// mirrors (set-tenant-tier.write.ts) upserts by the same deterministic
// aggregate-id.
async function seedTierAssignment(
  db: DbConnection,
  tenantId: TenantId,
  tier: string,
  adminUserId: string,
): Promise<void> {
  const by: SessionUser = { ...TestUsers.systemAdmin, tenantId, id: adminUserId };
  const tdb = createTenantDb({
    db,
    tenantId,
  });
  const result = await tierAssignmentExecutor.create(
    { id: tierAssignmentAggregateId(tenantId), tier, source: "manual", tenantId },
    by,
    tdb,
  );
  if (!result.isSuccess) {
    throw new Error(`seedTierAssignment: tenant ${tenantId} tier ${tier} failed`);
  }
}

// tags + notes + assignments for the tags feature-reference screenshots:
//   - tag-list management screen: colored catalog + non-zero usage counts
//   - note-list: rows to filter via the TagFilter header slot
//   - note-edit: a note carrying chips in its TagSection
// ponytail: no idempotency guard — the screenshot server boots a fresh ephemeral
// DB (KUMIKO_DEV_DB_NAME="") and runs this once; add a fetchOne-by-name guard if
// a persistent dev DB ever reuses the process.
async function seedTagsAndNotes(
  db: DbConnection,
  tenantId: TenantId,
  adminUserId: string,
): Promise<void> {
  const by: SessionUser = { ...TestUsers.systemAdmin, tenantId, id: adminUserId };
  const tdb = createTenantDb({
    db,
    tenantId,
  });

  const created = async (
    label: string,
    result: { isSuccess: boolean; data?: unknown },
  ): Promise<string> => {
    if (!result.isSuccess) throw new Error(`seedTagsAndNotes: ${label} failed`);
    const id = (result.data as { id?: string }).id;
    if (id === undefined) throw new Error(`seedTagsAndNotes: ${label} returned no id`);
    return id;
  };

  // scope "" = global (offered on every entity); a value restricts the tag to
  // that entityType in the picker. "billing" never matches a note → proves scope.
  const tags: ReadonlyArray<{ name: string; color: string; scope: string }> = [
    { name: "urgent", color: "#ef4444", scope: "" },
    { name: "backend", color: "#3b82f6", scope: "" },
    { name: "idea", color: "#22c55e", scope: "note" },
    { name: "billing", color: "#a855f7", scope: "invoice" },
  ];
  const tagId: Record<string, string> = {};
  for (const t of tags) {
    tagId[t.name] = await created(
      `tag ${t.name}`,
      await tagExecutor.create({ name: t.name, color: t.color, scope: t.scope }, by, tdb),
    );
  }

  // Note 0 gets a fixed id so the tags-section screenshot can deep-link to it.
  const notes: ReadonlyArray<{ id?: string; title: string }> = [
    { id: DEMO_NOTE_ID, title: "Refactor auth flow" },
    { title: "Q3 budget review" },
    { title: "Landing page copy" },
    // Six notes, so the note list is long enough to offer a search.
    { title: "Onboarding checklist" },
    { title: "Release retrospective" },
    { title: "Vendor shortlist" },
  ];
  const noteIds: string[] = [];
  for (const n of notes) {
    const data =
      n.id !== undefined
        ? { id: n.id, title: n.title, customFields: {} }
        : { title: n.title, customFields: {} };
    noteIds.push(await created(`note ${n.title}`, await noteExecutor.create(data, by, tdb)));
  }

  const assignments: ReadonlyArray<{ tag: string; note: number }> = [
    { tag: "urgent", note: 0 },
    { tag: "idea", note: 0 },
    { tag: "backend", note: 1 },
  ];
  for (const a of assignments) {
    const entityId = noteIds[a.note];
    if (entityId === undefined) continue;
    const id = tagAssignmentAggregateId(tenantId, tagId[a.tag] ?? "", "note", entityId);
    await created(
      `assign ${a.tag}`,
      await tagAssignmentExecutor.create(
        { id, tagId: tagId[a.tag] ?? "", entityType: "note", entityId },
        by,
        tdb,
      ),
    );
  }
}

async function seedCustomFieldsAndFolders(
  stack: Parameters<SeedFn>[0],
  tenantId: TenantId,
  adminUserId: string,
): Promise<void> {
  // Roles come from the tenant-membership row (server.ts auth.admin);
  // sessionChecker re-derives them per write.
  const by: SessionUser = {
    ...TestUsers.systemAdmin,
    tenantId,
    id: adminUserId,
  };

  await stack.http.writeOk(
    "custom-fields:write:define-tenant-field",
    {
      entityName: "note",
      fieldKey: "priority",
      serializedField: { type: "text" },
      required: false,
      searchable: false,
      displayOrder: 0,
    },
    by,
  );
  await stack.http.writeOk(
    "custom-fields:write:set-custom-field",
    {
      entityName: "note",
      entityId: DEMO_NOTE_ID,
      fieldKey: "priority",
      value: "High",
    },
    by,
  );
  // Generic entity-create strips the unknown `id` field (not an entity column)
  // and generates its own aggregate id → take the returned id for set-folder.
  const folder = await stack.http.writeOk<{ id: string }>(
    "folders:write:folder:create",
    { name: "Inbox" },
    by,
  );
  await stack.http.writeOk(
    "folders:write:set-folder",
    { entityType: "note", entityId: DEMO_NOTE_ID, folderId: folder.id },
    by,
  );
  await stack.eventDispatcher?.runOnce();
}

// personal-access-tokens — the store_api_tokens store is a direct-write table
// that the ephemeral screenshot DB doesn't auto-create (storeTable). Create
// it and seed two demo tokens for the logged-in admin so the "your tokens" list
// renders populated. Screenshot-only: hashes/prefixes are fake, never resolved.
async function seedApiTokens(db: DbConnection, tenantId: TenantId): Promise<void> {
  await unsafeCreateEntityTable(db, apiTokenEntity);
  const admin = await fetchOne<{ id: string }>(db, userTable, { email: ADMIN_EMAIL });
  if (!admin) return;
  const now = Temporal.Now.instant();
  const demo: ReadonlyArray<{ name: string; scopes: string[]; expiresInDays?: number }> = [
    { name: "CI deploy", scopes: ["pages:write", "tags:read"], expiresInDays: 90 },
    { name: "Ledger sync", scopes: ["ledger:read"] },
  ];
  for (const t of demo) {
    await insertOne(db, apiTokenTable, {
      id: generateId(),
      userId: admin.id,
      tenantId,
      name: t.name,
      tokenHash: `demo_${generateId()}`,
      prefix: `kpat_${generateId().slice(0, 6)}`,
      scopes: JSON.stringify(t.scopes),
      createdAt: now,
      expiresAt: t.expiresInDays ? now.add({ hours: 24 * t.expiresInDays }) : null,
      revokedAt: null,
    });
  }
}

const PRIVACY_BODY = [
  "## 1. Controller",
  "",
  "Acme Inc., 123 Example Street, 90001 Sample City.",
  "",
  "## 2. Data we collect",
  "",
  "This app sets **no tracking cookies** and uses no third-party analytics.",
  "",
  "## 3. Your rights (GDPR Art. 15–22)",
  "",
  "Access, rectification, erasure, restriction, portability, objection.",
].join("\n");

// Dispatcher state, not an event-sourced table: parks two invoice consumers the
// way a failing handler and an operator pause would leave them, so the
// jobs:event-consumers screens have a dead and a paused row to show.
async function seedEventConsumerStates(stack: Parameters<SeedFn>[0]): Promise<void> {
  const qualifiedNameOf = (consumer: string): string => {
    const found = [...stack.registry.getAllMultiStreamProjections().keys()].find(
      (name) => name === consumer || name.endsWith(`:${consumer}`),
    );
    if (!found) throw new Error(`seedEventConsumerStates: consumer "${consumer}" not registered`);
    return found;
  };
  const parked = [
    {
      consumer: INVOICE_TOTALS_CONSUMER,
      status: ConsumerStatuses.dead,
      attempts: 5,
      lastError:
        'TypeError: Cannot read properties of undefined (reading "amount") while applying invoice.created (event 48213): payload.lineItems[2].netPrice.amount is missing',
    },
    {
      consumer: OVERDUE_REMINDERS_CONSUMER,
      status: ConsumerStatuses.disabled,
      attempts: 0,
      lastError: null,
    },
  ];
  for (const { consumer, status, attempts, lastError } of parked) {
    await upsertOnConflict(
      stack.db,
      eventConsumerStateTable,
      {
        name: qualifiedNameOf(consumer),
        instanceId: SHARED_INSTANCE_SENTINEL,
        status,
        attempts,
        lastError,
      },
      { conflictKeys: ["name", "instanceId"], update: { status, attempts, lastError } },
    );
  }
}

export const seedScreenshotData: SeedFn = async (stack) => {
  const devTenant = DEV_TENANT_ID as TenantId;
  const betaTenant = BETA_TENANT_ID as TenantId;

  // managed-pages — two pages in the dev tenant for the page-list screen.
  await seedPage(stack.db, {
    tenantId: devTenant,
    slug: "about",
    lang: "en",
    title: "About Acme",
    body: [
      "# About Acme",
      "",
      "We build calm software for small teams. Acme was founded in 2019 in Hamburg and now supports more than 400 companies across Europe.",
      "",
      "## What we stand for",
      "",
      "- Software that stays out of your way",
      "- Fair, per-seat pricing without surprises",
      "- Your data stays in the EU",
      "",
      "Read more about how we handle data in our [privacy policy](/legal/privacy).",
    ].join("\n"),
    published: true,
  });
  await seedPage(stack.db, {
    tenantId: devTenant,
    slug: "pricing",
    lang: "en",
    title: "Pricing",
    body: "# Pricing\n\nSimple, per-seat pricing.",
    published: false,
  });

  // legal-pages — Public-Route /legal/privacy liest den text-block aus dem
  // SYSTEM_TENANT (anonymousAccess.defaultTenantId).
  await seedTextBlock(stack.db, {
    tenantId: SYSTEM_TENANT_ID,
    slug: "privacy",
    locale: "en",
    title: "Privacy Policy",
    content: PRIVACY_BODY,
    folder: "legal",
  });

  // template-resolver text-blocks — a folder tree for the content screen:
  // legal/ from the block above, plus marketing copy and one empty stub.
  for (const block of [
    {
      slug: "imprint",
      title: "Imprint",
      folder: "legal",
      content: "## Provider\n\n**Acme GmbH**\n\nLeipzig, Germany",
    },
    {
      slug: "hero",
      title: "Landing hero",
      folder: "page/marketing",
      content: "# Calm software\n\nEverything your team needs, nothing it doesn't.",
    },
    {
      slug: "pricing-intro",
      title: "Pricing intro",
      folder: "page/marketing",
      content: "Simple, per-seat pricing. No surprises at renewal.",
    },
    { slug: "faq-billing", title: "FAQ — Billing", folder: "page", content: null },
  ]) {
    await seedTextBlock(stack.db, { tenantId: SYSTEM_TENANT_ID, locale: "en", ...block });
  }

  // Real dev-admin identity (not TestUsers.systemAdmin — see resolveAdminUserId)
  // so the audit-log actor column resolves for these seeded writes. One lookup
  // for the whole tenant, not per record.
  const devAdminId = await resolveAdminUserId(stack.db);

  // The sample ships no storage provider selected; uploads, attachments and the GDPR export
  // worker (its ZIP goes through the tenant's file provider) fail without one.
  await stack.http.writeOk(
    "config:write:set",
    { key: "file-foundation:config:provider", value: "inmemory", scope: "system" },
    { ...TestUsers.systemAdmin, tenantId: devTenant, id: devAdminId },
  );

  // tags + notes + assignments in the dev tenant for the tags screenshots.
  await seedTagsAndNotes(stack.db, devTenant, devAdminId);

  // Distinct tiers per tenant — cap-overview's tenant-cap-list tier column
  // and facet filter (samples/e2e/cap-overview.spec.ts) need two different
  // values to actually filter on. "free"'s tighter limits (cap-overview-
  // caps.ts) also make the cards below cross the warn/danger thresholds
  // with a realistic seed count instead of needing hundreds of rows.
  await seedTierAssignment(stack.db, devTenant, "free", devAdminId);
  await seedTierAssignment(stack.db, betaTenant, "pro", devAdminId);

  // Further tenants without members or tier, so the tenant-cap-list is long enough to offer a search.
  for (const name of ["Gamma Workshop", "Delta Studio", "Epsilon Labs", "Zeta Bakery"]) {
    const key = name.toLowerCase().replace(" ", "-");
    await seedTenant(stack.db, { id: generateId() as TenantId, key, name });
  }

  // Push the dev tenant's "notes" cap past its free-tier limit (10) so the
  // my-caps/platform-tenant-caps cards screenshot shows the danger tone
  // (>=100%) alongside "tags"'s 4/5 = 80% warn tone from seedTagsAndNotes
  // above — otherwise both caps sit at 0%/40% default, and the tone
  // handling added for cap-cards-panel.tsx is never actually exercised.
  const notesHistoryAuthor: SessionUser = {
    ...TestUsers.systemAdmin,
    tenantId: devTenant,
    id: devAdminId,
  };
  for (let i = 0; i < 12; i++) {
    await stack.http.writeOk(
      NotesHistoryHandlers.addNote,
      { entityType: "note", entityId: DEMO_NOTE_ID, body: `Historical note entry ${i + 1}` },
      notesHistoryAuthor,
    );
  }

  // "seats" cap (cap-overview-caps.ts) counts tenant-membership rows. The
  // admin's own membership (server.ts) already puts both tenants at 1, but
  // that leaves the cap's default (neutral) tone unseeded on purpose — add
  // enough extra members to land clearly under the 80% warn threshold
  // (dev: 2/5 = 40%, beta: 3/20 = 15%), so all three CapUsageTone states
  // (default/warn/danger) are visible in one dashboard alongside notes'
  // 120% danger and tags' 80% warn. The members are real users: /members only
  // offers the data-rights row actions for a member whose user is active.
  // Emails avoid "admin" so e2e can tell these rows from the admin's own row.
  const extraMembers: readonly { readonly tenantId: TenantId; readonly name: string }[] = [
    { tenantId: devTenant, name: "member-dev-1" },
    { tenantId: betaTenant, name: "member-beta-1" },
    { tenantId: betaTenant, name: "member-beta-2" },
  ];
  for (const { tenantId, name } of extraMembers) {
    const { id: userId } = await seedUser(stack.db, {
      email: `${name}@example.test`,
      displayName: name,
    });
    await seedTenantMembership(stack.db, { userId, tenantId, roles: ["User"] });
  }

  // custom-fields + folders extension sections on note-edit.
  await seedCustomFieldsAndFolders(stack, devTenant, devAdminId);

  await seedEventConsumerStates(stack);

  // personal-access-tokens list for the admin (active tenant = dev).
  await seedApiTokens(stack.db, devTenant);

  // invite-create dispatches — the delivery-log screen renders notification
  // attempts, and only the real handler (not a projection write) produces
  // them; #2292.
  const inviter: SessionUser = { ...TestUsers.systemAdmin, tenantId: devTenant, id: devAdminId };
  for (const invitee of [
    { email: "amara.solis@example.com", role: "User" },
    { email: "devon.park@example.com", role: "User" },
    { email: "priya.nandan@example.com", role: "User" },
  ]) {
    await stack.http.writeOk("auth-email-password:write:invite-create", invitee, inviter);
  }

  // "Collected" demo: the admin has chosen one mail for deadline notices, three of them wait for it.
  await stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: DEADLINE_NEAR_NOTIFICATION, channel: "email", mode: "collected" },
    inviter,
  );
  for (const deadline of [
    { title: "Renew the lease for unit 4", body: "Ends on the 31st" },
    { title: "Approve the heating invoice", body: "Waiting for your approval" },
    { title: "Reply to the tenant of unit 7", body: "Due on Friday" },
  ]) {
    await stack.http.writeOk(DEADLINE_REMIND_HANDLER, { userId: devAdminId, ...deadline }, inviter);
  }

  // PDF template editor — system invoice + letterhead, one live and one draft tenant override.
  await seedPdfDocuments(stack, devAdminId);

  // reply-snippets — entries for the rich collection. Written through the
  // collection's own set-handler, the same path the editor uses, so the rows
  // carry whatever the handler derives instead of a hand-built projection.
  // The entries land in SYSTEM_TENANT because the screenshot admin reads the system
  // tenant, the same reason the text-block tree above seeds there. The admin holds no
  // membership there and the session check rejects a session in a tenant without one,
  // so the session stays in the dev tenant and tenantIdOverride targets the system
  // tenant, the path the platform editor takes; the admin's global SystemAdmin role
  // allows the override.
  // The real admin, not TestUsers.systemAdmin's id: the seed signs in with a live session row,
  // and the session list shows that row's user.
  const snippetAuthor: SessionUser = {
    ...TestUsers.systemAdmin,
    tenantId: devTenant,
    id: devAdminId,
  };
  for (const snippet of [
    {
      slug: "order-confirmed",
      title: "Order confirmed",
      content:
        "<p>Hi {{customerName}},</p><p>your order <strong>{{orderId}}</strong> is on its way. " +
        "We'll send a tracking link as soon as it ships.</p><p>— {{agentName}}</p>",
    },
    {
      slug: "refund-approved",
      title: "Refund approved",
      content:
        "<p>Hi {{customerName}},</p><p>we've approved the refund for {{orderId}}. " +
        "It should appear on your statement within five working days.</p><p>— {{agentName}}</p>",
    },
  ]) {
    // "html", not "rich": on a record contentFormat is the storage format,
    // while on the collection it names the editor. The rich editor stores HTML.
    await stack.http.writeOk(
      "template-resolver:write:reply-snippets-set",
      { ...snippet, locale: "en", contentFormat: "html", tenantIdOverride: SYSTEM_TENANT_ID },
      snippetAuthor,
    );
  }
};
