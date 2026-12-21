import {
  boolean,
  buildBaseColumns,
  type EntityTableMeta,
  index,
  instant,
  integer,
  table as pgTable,
  requireEntityTableMeta,
  sql,
  text,
  uniqueIndex,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createLongTextField,
  createNumberField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type {
  BroadcastReachValue,
  BroadcastScopeValue,
  BroadcastStateValue,
  PersonResult,
  RecipientStateValue,
} from "./constants.ts";

const operatorText = { personal: false, reason: "operator_authored_text" } as const;
const technical = { personal: false, reason: "technical_reference" } as const;
const userRef = { personal: false, reason: "pseudonymous_fk" } as const;

// One operator message to the people of many tenants. A platform row on the system tenant,
// like a delivery hold: only the operator sees and changes it.
export const broadcastEntity = createEntity({
  name: "broadcast",
  table: "read_broadcasts",
  systemStream: true,
  tenancy: "global",
  fields: {
    subject: createTextField({ required: true, ...operatorText }),
    text: createLongTextField({ required: true, ...operatorText }),
    linkUrl: createTextField(operatorText),
    linkLabel: createTextField(operatorText),
    scope: createTextField({ required: true, ...technical }),
    // JSON array of tenant ids while scope is "chosen".
    chosenTenantIds: createLongTextField(technical),
    reach: createTextField({ required: true, ...technical }),
    sendAt: createTimestampField(),
    state: createTextField({ required: true, ...technical }),
    round: createNumberField({ required: true, integer: true }),
    writtenByUserId: createTextField({ required: true, ...userRef }),
    lastChangedByUserId: createTextField({ required: true, ...userRef }),
    submittedByUserId: createTextField(userRef),
    submittedAt: createTimestampField(),
    approvedByUserId: createTextField(userRef),
    approvedAt: createTimestampField(),
    stoppedByUserId: createTextField(userRef),
    stoppedAt: createTimestampField(),
    resumedAt: createTimestampField(),
    resumedByUserId: createTextField(userRef),
    rejectedByUserId: createTextField(userRef),
    rejectedAt: createTimestampField(),
    approvalWithdrawnByUserId: createTextField(userRef),
    approvalWithdrawnAt: createTimestampField(),
    cancelledByUserId: createTextField(userRef),
    cancelledAt: createTimestampField(),
    stopReason: createTextField(operatorText),
    rejectionNote: createTextField(operatorText),
    recipientCount: createNumberField({ integer: true }),
    // JSON list of { tenantId, reason, count } frozen with the approval.
    excludedJson: createLongTextField(technical),
  },
});

export const broadcastsTable = pgTable("read_broadcasts", {
  ...buildBaseColumns(false, "uuid"),
  subject: text("subject").notNull(),
  text: text("text").notNull(),
  linkUrl: text("link_url"),
  linkLabel: text("link_label"),
  scope: text("scope").notNull().$type<BroadcastScopeValue>(),
  chosenTenantIds: text("chosen_tenant_ids"),
  reach: text("reach").notNull().$type<BroadcastReachValue>(),
  sendAt: instant("send_at"),
  state: text("state").notNull().$type<BroadcastStateValue>(),
  round: integer("round").notNull().default(1),
  writtenByUserId: text("written_by_user_id").notNull(),
  lastChangedByUserId: text("last_changed_by_user_id").notNull(),
  submittedByUserId: text("submitted_by_user_id"),
  submittedAt: instant("submitted_at"),
  approvedByUserId: text("approved_by_user_id"),
  approvedAt: instant("approved_at"),
  stoppedByUserId: text("stopped_by_user_id"),
  stoppedAt: instant("stopped_at"),
  resumedAt: instant("resumed_at"),
  resumedByUserId: text("resumed_by_user_id"),
  rejectedByUserId: text("rejected_by_user_id"),
  rejectedAt: instant("rejected_at"),
  approvalWithdrawnByUserId: text("approval_withdrawn_by_user_id"),
  approvalWithdrawnAt: instant("approval_withdrawn_at"),
  cancelledByUserId: text("cancelled_by_user_id"),
  cancelledAt: instant("cancelled_at"),
  stopReason: text("stop_reason"),
  rejectionNote: text("rejection_note"),
  recipientCount: integer("recipient_count"),
  excludedJson: text("excluded_json"),
});

export type BroadcastRow = {
  readonly id: string;
  readonly version: number;
  readonly insertedAt: Temporal.Instant;
  readonly subject: string;
  readonly text: string;
  readonly linkUrl: string | null;
  readonly linkLabel: string | null;
  readonly scope: BroadcastScopeValue;
  readonly chosenTenantIds: string | null;
  readonly reach: BroadcastReachValue;
  readonly sendAt: Temporal.Instant | null;
  readonly state: BroadcastStateValue;
  readonly round: number;
  readonly writtenByUserId: string;
  readonly lastChangedByUserId: string;
  readonly submittedByUserId: string | null;
  readonly submittedAt: Temporal.Instant | null;
  readonly approvedByUserId: string | null;
  readonly approvedAt: Temporal.Instant | null;
  readonly stoppedByUserId: string | null;
  readonly stoppedAt: Temporal.Instant | null;
  readonly resumedAt: Temporal.Instant | null;
  readonly resumedByUserId: string | null;
  readonly rejectedByUserId: string | null;
  readonly rejectedAt: Temporal.Instant | null;
  readonly approvalWithdrawnByUserId: string | null;
  readonly approvalWithdrawnAt: Temporal.Instant | null;
  readonly cancelledByUserId: string | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly stopReason: string | null;
  readonly rejectionNote: string | null;
  readonly recipientCount: number | null;
  readonly excludedJson: string | null;
};

const RECIPIENTS_BROADCAST_USER_UNIQUE = "store_broadcast_recipients_broadcast_user_unique";
const RECIPIENTS_TENANT_STATE_INDEX = "store_broadcast_recipients_tenant_state_idx";

// The people a broadcast was frozen to at its approval, one row per person (someone in several
// tenants gets one message). tenantId is the tenant that sends to the person. No events:
// the delivery log carries the history of every hand-over.
export const broadcastRecipientsTable = pgTable(
  "store_broadcast_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    broadcastId: uuid("broadcast_id").notNull(),
    userId: text("user_id").notNull(),
    state: text("state").notNull().$type<RecipientStateValue>(),
    mailOnly: boolean("mail_only").notNull().default(false),
    // Set when the person deleted their account: the row stays with a random userId and this outcome.
    result: text("result").$type<PersonResult>(),
    // What the mail came to, copied from the delivery log while it still has the row.
    settledResult: text("settled_result").$type<PersonResult>(),
    // Set on the person the delivery's hourly limit turned away: their tenant is not tried again before this.
    heldUntil: instant("held_until"),
    createdAt: instant("created_at").default(sql`now()`).notNull(),
  },
  (t) => [
    uniqueIndex(RECIPIENTS_BROADCAST_USER_UNIQUE).on(t.broadcastId, t.userId),
    index(RECIPIENTS_TENANT_STATE_INDEX).on(t.tenantId, t.state),
  ],
);

export const broadcastRecipientsTableMeta: EntityTableMeta = requireEntityTableMeta(
  broadcastRecipientsTable,
  "broadcastRecipientsTable",
);

export type BroadcastRecipientRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly broadcastId: string;
  readonly userId: string;
  readonly state: RecipientStateValue;
  // Set on resume for people whose app entry already exists: only the mail is sent again.
  readonly mailOnly: boolean;
  readonly result: PersonResult | null;
  readonly settledResult: PersonResult | null;
  readonly heldUntil: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
};
