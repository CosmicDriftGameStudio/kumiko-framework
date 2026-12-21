import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  defineQueryHandler,
  type HandlerContext,
  isUuid,
  parseTenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError } from "@cosmicdrift/kumiko-framework/errors";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { errorKindOf } from "../../shared/index.ts";
import { EMAIL_CHANNEL_NAME } from "../constants.ts";
import { isRecipientDeleted } from "../jobs.ts";
import { catalogEntryOf, proofKeepDaysOf } from "../notification-catalog.ts";
import { createNotificationLabeller } from "../notification-label.ts";
import { type NotificationLinkFor, notificationLinkOf } from "../notification-link.ts";
import {
  loadSubjects,
  type NotificationSubjectFor,
  subjectKeyOf,
  targetRefOfRow,
} from "../notification-subject.ts";
import { proofPlainText, proofStages } from "../proof-view.ts";
import { openProofContent } from "../proofs.ts";
import { deliveryAttemptsTable, deliveryProofsTable } from "../tables.ts";
import { loadTenantNames } from "../tenant-names.ts";
import type { ProofNote } from "../web/proof-names.ts";
import {
  type DeliveryLogRow,
  loadDisplayNames,
  onBehalfNoteOf,
  toClientError,
  toClientRow,
} from "./log.query.ts";

type AttemptRow = DeliveryLogRow & { addressHash: string | null };
type ProofRow = { content: string; keepUntil: Temporal.Instant };

const NOT_READ_NOTE: ProofNote = { key: "delivery.proof.notRead" };

// Loaded on demand: a static import would close the cycle delivery -> audit -> channel-in-app -> delivery.
async function recordProofOpened(ctx: HandlerContext, attemptId: string): Promise<void> {
  const { AUDIT_FEATURE, recordAccess } = await import("../../audit/index.ts");
  // skip: no audit feature, so nothing to write to
  if (ctx.registry.getFeature(AUDIT_FEATURE) === undefined) return;
  await recordAccess(ctx, { subjectType: "delivery-proof", subjectId: attemptId, action: "read" });
}

function dayText(instant: Temporal.Instant, locale: string, timeZone: string): string {
  return instant.toZonedDateTimeISO(timeZone).toLocaleString(locale, { dateStyle: "long" });
}

// A bounce can still arrive after this was read, so the page says when the facts were taken.
function timesOf(
  ctx: HandlerContext,
  row: AttemptRow,
): { readonly whenText: string; readonly asOfText: string } {
  const timeText = (instant: Temporal.Instant): string =>
    instant
      .toZonedDateTimeISO(ctx.tz.tenant)
      .toLocaleString(ctx.locale, { dateStyle: "long", timeStyle: "short" });
  return { whenText: timeText(row.createdAt), asOfText: timeText(ctx.tz.now()) };
}

function keepNoteOf(input: {
  readonly hasText: boolean;
  readonly neverLeft: boolean;
  readonly isWaiting: boolean;
  readonly proof: ProofRow | undefined;
  readonly keepsProof: boolean;
  readonly personDeleted: boolean;
  readonly expired: boolean;
  readonly locale: string;
  readonly timeZone: string;
}): ProofNote {
  const { proof } = input;
  if (input.hasText && proof !== undefined) {
    const date = dayText(proof.keepUntil, input.locale, input.timeZone);
    // A send that failed after the text was sealed keeps that text: it is the attempt's, not a sent mail's.
    return input.neverLeft
      ? { key: "delivery.proof.keep.untilNotSent", params: { date } }
      : { key: "delivery.proof.keep.until", params: { date } };
  }
  if (input.neverLeft) return { key: "delivery.proof.keep.notSent" };
  if (!input.keepsProof) return { key: "delivery.proof.keep.none" };
  if (input.personDeleted) return { key: "delivery.proof.keep.deleted" };
  if (proof !== undefined) return { key: "delivery.proof.keep.locked" };
  if (input.isWaiting) return { key: "delivery.proof.keep.waiting" };
  return { key: input.expired ? "delivery.proof.keep.expired" : "delivery.proof.keep.missing" };
}

async function loadAttempt(db: TenantDb, tenantId: string, id: string): Promise<AttemptRow> {
  // A malformed id is an unknown delivery, not a database cast error.
  const [row] = isUuid(id)
    ? await selectMany<AttemptRow>(db, deliveryAttemptsTable, { id, tenantId })
    : [];
  // Only mails have a proof page; another channel is as unknown as a missing id.
  if (row === undefined || row.channel !== EMAIL_CHANNEL_NAME) {
    throw new NotFoundError("deliveryAttempt", id);
  }
  return row;
}

type ProofSubjectOptions = {
  readonly linkFor: NotificationLinkFor | undefined;
  readonly subjectFor: NotificationSubjectFor | undefined;
};

// "Betrifft": the record the mail is about, linked when the app has a page for it.
async function linkedSubjectNoteOf(
  ctx: HandlerContext,
  db: TenantDb,
  row: AttemptRow,
  options: ProofSubjectOptions,
): Promise<ProofNote | null> {
  const target = targetRefOfRow(row);
  if (target === undefined) return null;
  const subjects = await loadSubjects(
    [row],
    options.subjectFor,
    () => db,
    (error) => ctx.obs.log.warn(`delivery.proof subject lookup failed: ${errorKindOf(error)}`),
  );
  const subject = subjects.get(subjectKeyOf(row));
  const tenantId = parseTenantId(row.tenantId);
  if (subject === undefined || tenantId === null) return null;
  const href = notificationLinkOf({ url: undefined, target }, tenantId, options.linkFor, (error) =>
    ctx.obs.log.warn(`delivery.proof link mapping failed: ${errorKindOf(error)}`),
  );
  return {
    key: "delivery.proof.subject",
    params: { subject },
    ...(href !== undefined && { href }),
  };
}

type SealedMail = {
  readonly proof: ProofRow | undefined;
  readonly personDeleted: boolean;
  readonly content: Awaited<ReturnType<typeof openProofContent>>;
};

async function openSealedMail(
  ctx: HandlerContext,
  db: TenantDb,
  row: AttemptRow,
): Promise<SealedMail> {
  const { tenantId } = row;
  const [proof] = await selectMany<ProofRow>(db, deliveryProofsTable, {
    deliveryAttemptId: row.id,
    tenantId,
  });
  // A route recipient has no account that could be deleted.
  const personDeleted =
    row.recipientId !== null &&
    isUuid(row.recipientId) &&
    (await isRecipientDeleted(db, ctx.registry, row.recipientId));
  // The text goes with the account, whichever key sealed it.
  const content =
    proof === undefined || personDeleted
      ? null
      : await openProofContent(proof.content, { tenantId }, ctx.services.configEncryption);
  if (content !== null) await recordProofOpened(ctx, row.id);
  return { proof, personDeleted, content };
}

function isKeepTimeOver(row: AttemptRow, keepDays: number | undefined, now: Temporal.Instant) {
  if (keepDays === undefined) return false;
  return row.createdAt.add({ hours: keepDays * 24 }).epochMilliseconds < now.epochMilliseconds;
}

export function createProofDetailQuery(roles: readonly string[], options: ProofSubjectOptions) {
  return defineQueryHandler({
    name: "proof-detail",
    schema: z.object({ id: z.string().min(1).max(64) }),
    access: { roles },
    // Opening a sealed mail text is a logged act of a person.
    agent: { expose: false },
    description:
      "Returns one recorded email delivery of the caller's own workspace for the proof page (other channels are not found): kind of message, person, address, time in the workspace's time zone, the three stages (sent, accepted by the mail provider, came back), and, while one is kept, subject and plain text of the mail. Says plainly when no text is kept, when it was deleted with the account, or when it cannot be opened. Never claims the mail was read. A SystemAdmin sees only deliveries of their own workspace here.",
    // The mail text of another workspace stays closed to everyone, SystemAdmin included.
    systemScope: true,
    handler: async (query, ctx) => {
      const { tenantId } = query.user;
      const db = ctx.systemDb.scopedTo(tenantId);
      const row = await loadAttempt(db, tenantId, query.payload.id);

      const entry = catalogEntryOf(ctx.registry, row.notificationType);
      const keepDays = entry === undefined ? undefined : proofKeepDaysOf(entry);
      const { proof, personDeleted, content } = await openSealedMail(ctx, db, row);

      const displayNames = await loadDisplayNames(db, ctx.registry, [row]);
      const shown = await toClientRow(
        row,
        displayNames,
        createNotificationLabeller(ctx.registry, ctx.locale),
      );
      const stages = proofStages({ ...row, error: toClientError(row.error) });
      const onBehalfNote = onBehalfNoteOf(row, displayNames);
      const subjectNote = await linkedSubjectNoteOf(ctx, db, row, options);
      const tenantNames = await loadTenantNames(db, [tenantId]);
      const times = timesOf(ctx, row);
      const address = content?.address ?? shown.recipient;

      return {
        id: row.id,
        typeLabel: shown.typeLabel,
        recipientLabel: shown.recipientLabel,
        // The full address only comes from the kept proof; without it the masked one stays.
        address,
        hasAddress: typeof address === "string" && address !== "",
        tenantName: tenantNames.get(tenantId) ?? "",
        // The mail's own subject titles the page; without a kept text the kind does.
        heading: content?.subject ?? shown.typeLabel,
        subline: createDeclaredI18n(ctx.registry).t("delivery.proof.subline", ctx.locale, {
          name: shown.recipientLabel,
          when: times.whenText,
        }),
        ...times,
        onBehalfNote,
        isOnBehalf: onBehalfNote !== null,
        subjectNote,
        hasSubject: subjectNote !== null,
        hasContent: content !== null,
        subject: content?.subject ?? "",
        text: content === null ? "" : proofPlainText(content),
        stepSent: stages.sent,
        stepAccepted: stages.accepted,
        stepBounced: stages.bounced,
        cameBack: stages.cameBack,
        wasSent: stages.wasSent,
        notReadNote: NOT_READ_NOTE,
        keepNote: keepNoteOf({
          hasText: content !== null,
          neverLeft: stages.neverLeft,
          isWaiting: row.status === "queued",
          proof,
          keepsProof: keepDays !== undefined,
          personDeleted,
          expired: isKeepTimeOver(row, keepDays, ctx.tz.now()),
          locale: ctx.locale,
          timeZone: ctx.tz.tenant,
        }),
        nextStepNote: stages.nextStep,
        hasNextStep: stages.nextStep !== null,
        addressHash: row.addressHash,
        canViewAddress: stages.nextStep !== null && row.addressHash !== null,
      };
    },
  });
}
