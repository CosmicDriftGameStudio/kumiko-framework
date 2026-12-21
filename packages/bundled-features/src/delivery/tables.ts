import { piiCiphertextMaxLengthFor } from "@cosmicdrift/kumiko-framework/crypto";
import {
  boolean,
  buildBaseColumns,
  buildEntityTable,
  type EntityTableMeta,
  index,
  instant,
  table as pgTable,
  requireEntityTableMeta,
  sql,
  text,
  uniqueIndex,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createBooleanField,
  createEntity,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

// Delivery-log is an append-only stream of per-attempt records. The stream
// of truth lives in the events-Tabelle (one aggregate per attempt, event
// type `delivery:event:attempt`). An INLINE projection materialises each
// event into a row of deliveryAttemptsTable for the log-query handler —
// same TX as the event-append, so callers can read their own writes
// synchronously. No r.entity is registered for `deliveryAttempt`: the
// boot-validator accepts events-only projection sources as long as every
// apply-key is a registered domain-event (see registry.ts).
//
// PK = event aggregate-id (uuid). Keeps the projection row linked back to
// its event stream 1:1 — same convention as jobRunsTable + tenantSecretsTable.
// Event replays stay idempotent (primary-key conflict instead of duplicate rows).
const DELIVERY_ATTEMPTS_TENANT_CREATED_INDEX = "store_delivery_attempts_tenant_id_created_at_idx";
const DELIVERY_ATTEMPTS_ADDRESS_TENANT_INDEX = "store_delivery_attempts_address_hash_tenant_id_idx";
const DELIVERY_ATTEMPTS_TENANT_IDEMPOTENCY_INDEX =
  "store_delivery_attempts_tenant_id_idempotency_key_idx";
const DELIVERY_ATTEMPTS_TENANT_COLLECTED_INTO_INDEX =
  "store_delivery_attempts_tenant_id_collected_into_idx";
const DELIVERY_ATTEMPTS_TENANT_RECIPIENT_CREATED_INDEX =
  "store_delivery_attempts_tenant_id_recipient_id_created_at_idx";

export const deliveryAttemptsTable = pgTable(
  "store_delivery_attempts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    notificationType: text("notification_type").notNull(),
    channel: text("channel").notNull(),
    // User-IDs as UUID-strings post-ES migration.
    recipientId: text("recipient_id"),
    recipientAddress: text("recipient_address"),
    status: text("status").notNull().$type<"queued" | "sent" | "failed" | "skipped">(),
    error: text("error"),
    // true = confirmed by the provider; false = accepted without confirmation; null = unknown.
    confirmed: boolean("confirmed"),
    // Default covers rows that predate the column; new rows always carry the
    // notify() priority from the event payload.
    priority: text("priority").notNull().default("normal").$type<"critical" | "normal" | "low">(),
    createdAt: instant("created_at").default(sql`now()`).notNull(),
    // Null for attempts of notify() calls without an idempotencyKey and for rows that predate the column.
    idempotencyKey: text("idempotency_key"),
    // Blind-index hash of the full address; null without a blind-index key and for rows that predate the column.
    addressHash: text("address_hash"),
    // The attempt of the collected mail this notification went out in; null for every other row.
    collectedIntoAttemptId: uuid("collected_into_attempt_id"),
    // The absent person this copy went out for; null for every notification sent to its own recipient.
    onBehalfOfUserId: text("on_behalf_of_user_id"),
    // The absences such a copy stands for, comma separated: ending all of them drops a waiting copy.
    onBehalfAbsenceIds: text("on_behalf_absence_ids"),
    // The page the notification is about (screen and record); null when the caller named none.
    targetScreenId: text("target_screen_id"),
    targetEntityId: text("target_entity_id"),
  },
  (t) => [
    index(DELIVERY_ATTEMPTS_TENANT_CREATED_INDEX).on(t.tenantId, t.createdAt),
    // Leads with the hash: the SystemAdmin address search filters by hash without a tenant.
    index(DELIVERY_ATTEMPTS_ADDRESS_TENANT_INDEX).on(t.addressHash, t.tenantId, t.createdAt),
    index(DELIVERY_ATTEMPTS_TENANT_IDEMPOTENCY_INDEX).on(t.tenantId, t.idempotencyKey),
    index(DELIVERY_ATTEMPTS_TENANT_COLLECTED_INTO_INDEX).on(t.tenantId, t.collectedIntoAttemptId),
    // Last collected mail and the proof search of one person must not read a whole tenant's log.
    index(DELIVERY_ATTEMPTS_TENANT_RECIPIENT_CREATED_INDEX).on(
      t.tenantId,
      t.recipientId,
      t.createdAt,
    ),
  ],
);

// Event projection without an entity: the id comes from the attempt stream and there are no
// audit or version columns. It is registered via r.storeTable because that is the only register
// for tables without an entity; the store_ prefix is the deliberate exception here.
export const deliveryAttemptsTableMeta: EntityTableMeta = requireEntityTableMeta(
  deliveryAttemptsTable,
  "deliveryAttemptsTable",
);

const COLLECTED_ITEMS_TENANT_QUEUED_INDEX = "store_delivery_collected_items_tenant_queued_idx";
const COLLECTED_ITEMS_ATTEMPT_UNIQUE = "store_delivery_collected_items_attempt_unique";

// Notifications that wait for the next collected mail. No events: the attempt's own stream carries
// the history, this table only holds the sealed content until the mail goes out.
export const deliveryCollectedItemsTable = pgTable(
  "store_delivery_collected_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    recipientId: text("recipient_id").notNull(),
    // Unique, so a retried send job never queues the same notification twice.
    deliveryAttemptId: uuid("delivery_attempt_id").notNull(),
    notificationType: text("notification_type").notNull(),
    priority: text("priority").notNull().$type<"critical" | "normal" | "low">(),
    notifyCallId: text("notify_call_id"),
    subjectKey: text("subject_key"),
    queuedAt: instant("queued_at").notNull(),
    // Idempotency key of the collected mail this item was assigned to before it was queued; set so
    // a run that stopped halfway finishes the same mail instead of building a second one.
    mailKey: text("mail_key"),
    // Sealed like the job payload content; opened with the tenant's cipher when the mail is built.
    content: text("content").notNull(),
    createdAt: instant("created_at").default(sql`now()`).notNull(),
  },
  (t) => [
    index(COLLECTED_ITEMS_TENANT_QUEUED_INDEX).on(t.tenantId, t.queuedAt),
    uniqueIndex(COLLECTED_ITEMS_ATTEMPT_UNIQUE).on(t.deliveryAttemptId),
  ],
);

export const deliveryCollectedItemsTableMeta: EntityTableMeta = requireEntityTableMeta(
  deliveryCollectedItemsTable,
  "deliveryCollectedItemsTable",
);

const PROOFS_TENANT_INDEX = "store_delivery_proofs_tenant_id_idx";
const PROOFS_KEEP_UNTIL_INDEX = "store_delivery_proofs_keep_until_idx";
const PROOFS_ATTEMPT_UNIQUE = "store_delivery_proofs_attempt_unique";

// The text of a mail that has to stay provable. No events: the attempt's own stream carries the
// history, this table only holds the sealed text until keep_until.
export const deliveryProofsTable = pgTable(
  "store_delivery_proofs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    // Unique, so a retried send job never stores the proof twice.
    deliveryAttemptId: uuid("delivery_attempt_id").notNull(),
    // Null for a send to an address without an account.
    recipientId: text("recipient_id"),
    notificationType: text("notification_type").notNull(),
    // Sealed under the key of the recipient (without an account: of the tenant), so forgetting the person makes it unreadable, also in backups.
    content: text("content").notNull(),
    keepUntil: instant("keep_until").notNull(),
    createdAt: instant("created_at").default(sql`now()`).notNull(),
  },
  (t) => [
    uniqueIndex(PROOFS_ATTEMPT_UNIQUE).on(t.deliveryAttemptId),
    index(PROOFS_TENANT_INDEX).on(t.tenantId),
    index(PROOFS_KEEP_UNTIL_INDEX).on(t.keepUntil),
  ],
);

export const deliveryProofsTableMeta: EntityTableMeta = requireEntityTableMeta(
  deliveryProofsTable,
  "deliveryProofsTable",
);

// User-scoped opt-in/opt-out for (notificationType, channel) pairs. Post-ES
// refactor: each row is a notificationPreference aggregate with
// `.created / .updated / .deleted` lifecycle events written via the
// event-store executor. The unique index on (tenant, user, type, channel)
// is the effective natural key; the uuid PK is the aggregate id.
export const notificationPreferenceEntity = createEntity({
  name: "notification-preference",
  table: "read_notification_preferences",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    notificationType: createTextField({
      required: true,
      personal: false,
      reason: "technical_reference",
    }), // qualified name or "*"
    channel: createTextField({ required: true, personal: false, reason: "technical_reference" }), // "inApp", "email", a chat channel, or "*"
    enabled: createBooleanField({ default: true }),
    onlyUnread: createBooleanField({ default: false }),
    // The person took their choice back: the row stays, but the team default and the catalog decide.
    followsDefault: createBooleanField({ default: false }),
    // Mail only in the collected mail at fixed times; email only.
    collected: createBooleanField({ default: false }),
  },
});

// The team default for one (tenant, category, channel); a null mode is a cleared default.
export const notificationPolicyEntity = createEntity({
  name: "notification-policy",
  table: "read_notification_policies",
  fields: {
    category: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    channel: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    mode: createTextField({ personal: false, reason: "technical_reference" }),
    locked: createBooleanField({ default: false }),
    setByUserId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
    // Empty = the default for every member; a role name narrows it to the members with that role.
    role: createTextField({
      required: true,
      default: "",
      personal: false,
      reason: "technical_reference",
    }),
  },
});

export const notificationPoliciesTable = pgTable(
  "read_notification_policies",
  {
    ...buildBaseColumns(false, "uuid"),
    category: text("category").notNull(),
    channel: text("channel").notNull(),
    mode: text("mode"),
    locked: boolean("locked").default(false).notNull(),
    setByUserId: text("set_by_user_id"),
    role: text("role").default("").notNull(),
  },
  (table) => [
    uniqueIndex("read_notification_policies_unique").on(
      table.tenantId,
      table.category,
      table.channel,
      table.role,
    ),
  ],
);

export const notificationPreferencesTable = pgTable(
  "read_notification_preferences",
  {
    ...buildBaseColumns(false, "uuid"),
    userId: text("user_id").notNull(),
    notificationType: text("notification_type").notNull(),
    channel: text("channel").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    onlyUnread: boolean("only_unread").default(false).notNull(),
    followsDefault: boolean("follows_default").default(false).notNull(),
    collected: boolean("collected").default(false).notNull(),
  },
  (table) => [
    uniqueIndex("read_notification_preferences_unique").on(
      table.tenantId,
      table.userId,
      table.notificationType,
      table.channel,
    ),
  ],
);

// Opt-out for a recipient ADDRESS that has no user account (direct sends via
// `ctx.notify(type, { route: { email } })`). addressHash is a keyed HMAC
// (computeBlindIndex over the normalized address) — the plaintext address
// never reaches this entity or the token that unsubscribes it.
// A row's mere existence is the opt-out; there is no `enabled` toggle to flip.
// Resubscribing (removeAddressOptOut) hard-deletes the row instead — the
// entity has no softDelete, and a later re-opt-out for the same address
// picks the next id generation (see addressOptOutAggregateId) since the
// deleted stream can't be revived.
export const notificationAddressOptOutEntity = createEntity({
  name: "notification-address-opt-out",
  table: "read_notification_address_opt_outs",
  fields: {
    addressHash: createTextField({ required: true, personal: false, reason: "keyed_hash" }),
    notificationType: createTextField({
      required: true,
      personal: false,
      reason: "technical_reference",
    }),
    channel: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});

export const notificationAddressOptOutsTable = pgTable(
  "read_notification_address_opt_outs",
  {
    ...buildBaseColumns(false, "uuid"),
    addressHash: text("address_hash").notNull(),
    notificationType: text("notification_type").notNull(),
    channel: text("channel").notNull(),
  },
  (table) => [
    uniqueIndex("read_notification_address_opt_outs_unique").on(
      table.tenantId,
      table.addressHash,
      table.notificationType,
      table.channel,
    ),
  ],
);

// A mail address whose mails came back: nothing but security mails goes to it in this tenant.
// The row is never deleted, only switched off, so one address has one stream for good.
export const notificationAddressBlockEntity = createEntity({
  name: "notification-address-block",
  table: "read_notification_address_blocks",
  fields: {
    addressHash: createTextField({ required: true, personal: false, reason: "keyed_hash" }),
    reason: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    active: createBooleanField({ default: true }),
    liftedBy: createTextField({ personal: false, reason: "pseudonymous_fk" }),
  },
});

export const notificationAddressBlocksTable = pgTable(
  "read_notification_address_blocks",
  {
    ...buildBaseColumns(false, "uuid"),
    addressHash: text("address_hash").notNull(),
    reason: text("reason").notNull(),
    active: boolean("active").default(true).notNull(),
    liftedBy: text("lifted_by"),
  },
  (table) => [
    uniqueIndex("read_notification_address_blocks_unique").on(table.tenantId, table.addressHash),
  ],
);

export const HOLD_REASON_MAX_LENGTH = 200;

// A pause of queued mails for one tenant, channel or notification type (null = all). It lives on
// the system tenant: only the operator sets it.
export const deliveryHoldEntity = createEntity({
  name: "delivery-hold",
  table: "read_delivery_holds",
  systemStream: true,
  tenancy: "global",
  fields: {
    heldTenantId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
    channel: createTextField({ personal: false, reason: "technical_reference" }),
    notificationType: createTextField({ personal: false, reason: "technical_reference" }),
    // Free text of the operator, mostly about the held tenant. A hold lives on the system tenant, so
    // only a key per hold can be erased when that tenant is destroyed.
    reason: createTextField({
      required: true,
      personal: { of: "id" },
      find: "none",
      maxLength: piiCiphertextMaxLengthFor(HOLD_REASON_MAX_LENGTH),
    }),
    status: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    releaseMode: createTextField({ personal: false, reason: "technical_reference" }),
    releasedAt: createTimestampField(),
    setByUserId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
    releasedByUserId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
  },
});

// One row per person who set quiet hours; no row means none. It follows the person across tenants.
export const deliveryQuietHoursEntity = createEntity({
  name: "delivery-quiet-hours",
  description:
    "The daily window in which one person gets no non-urgent messages: start and end as local wall-clock time (HH:MM) in the person's own time zone.",
  table: "read_delivery_quiet_hours",
  systemStream: true,
  tenancy: "global",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    startTime: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    endTime: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
  indexes: [{ unique: true, columns: ["userId"], name: "read_delivery_quiet_hours_user_unique" }],
});

export const deliveryQuietHoursTable = buildEntityTable(deliveryQuietHoursEntity);

// The moment the occasion of a notification (its subjectKey) fell away in one tenant; what was
// queued before it is not sent. One row per (tenant, subjectKey), moved forward on every withdrawal.
export const deliveryWithdrawalEntity = createEntity({
  name: "delivery-withdrawal",
  table: "read_delivery_withdrawals",
  // Far longer than any message stays queued, so a pruned stop has nothing left to hold back.
  streamRetention: { keepFor: "90d" },
  fields: {
    subjectKey: createTextField({
      required: true,
      personal: false,
      reason: "names_an_occasion_not_a_person",
    }),
    withdrawnAt: createTimestampField({ required: true }),
  },
});

export const deliveryWithdrawalsTable = pgTable(
  "read_delivery_withdrawals",
  {
    ...buildBaseColumns(false, "uuid"),
    subjectKey: text("subject_key").notNull(),
    withdrawnAt: instant("withdrawn_at").notNull(),
  },
  (table) => [uniqueIndex("read_delivery_withdrawals_unique").on(table.tenantId, table.subjectKey)],
);

// A person is away from startsOn to endsOn and the notifications marked `substitute` also go to the
// substitute. Whether someone is absent today is computed from these days, never stored. The days are
// ISO text (YYYY-MM-DD); they only ever compare with each other and with today's day as text.
export const deliveryAbsenceEntity = createEntity({
  name: "delivery-absence",
  table: "read_delivery_absences",
  fields: {
    userId: createTextField({ required: true, personal: false, reason: "pseudonymous_fk" }),
    substituteUserId: createTextField({
      required: true,
      personal: false,
      reason: "pseudonymous_fk",
    }),
    startsOn: createTextField({
      required: true,
      personal: false,
      reason: "names_an_occasion_not_a_person",
    }),
    endsOn: createTextField({
      required: true,
      personal: false,
      reason: "names_an_occasion_not_a_person",
    }),
    cancelledAt: createTimestampField(),
    setByUserId: createTextField({ personal: false, reason: "pseudonymous_fk" }),
  },
});

export const deliveryAbsencesTable = pgTable(
  "read_delivery_absences",
  {
    ...buildBaseColumns(false, "uuid"),
    userId: text("user_id").notNull(),
    substituteUserId: text("substitute_user_id").notNull(),
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on").notNull(),
    cancelledAt: instant("cancelled_at"),
    setByUserId: text("set_by_user_id"),
  },
  (table) => [index("read_delivery_absences_tenant_user_idx").on(table.tenantId, table.userId)],
);

export const deliveryHoldsTable = pgTable("read_delivery_holds", {
  ...buildBaseColumns(false, "uuid"),
  heldTenantId: text("held_tenant_id"),
  channel: text("channel"),
  notificationType: text("notification_type"),
  reason: text("reason").notNull(),
  status: text("status").notNull().$type<"active" | "released">(),
  releaseMode: text("release_mode").$type<"send" | "discard">(),
  releasedAt: instant("released_at"),
  setByUserId: text("set_by_user_id"),
  releasedByUserId: text("released_by_user_id"),
});
