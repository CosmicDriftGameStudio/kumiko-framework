import { fetchOne, updateMany, upsertByPk } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { registerAbsenceScreens } from "./absence-screens.ts";
import { registerDeliveryAdminScreens } from "./admin-screens.ts";
import { rememberConnectionNameChannel } from "./attempt-log.ts";
import {
  attemptRowWrite,
  feedbackRowChange,
  type StoredAttemptState,
} from "./attempt-log-projection.ts";
import { pruneDeliveryHistory, resolveAttemptLogRetentionDays } from "./attempt-log-retention.ts";
import { registerCollectedMail, resolveCollectedMailHours } from "./collected-mail.ts";
import {
  DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT,
  DELIVERY_ATTEMPT_EVENT,
  DELIVERY_ATTEMPT_FEEDBACK_EVENT,
  DELIVERY_CHANNEL_EXTENSION,
  DeliveryJobNames,
} from "./constants.ts";
import {
  addressLookedUpSchema,
  DELIVERY_ATTEMPT_COMPATIBLE_FINGERPRINTS,
  type DeliveryAttemptPayload,
  deliveryAttemptAddressErasedSchema,
  deliveryAttemptFeedbackSchema,
  deliveryAttemptSchema,
} from "./events.ts";
import { absenceDefaultsQuery } from "./handlers/absence-defaults.query.ts";
import { absenceOptionsQuery } from "./handlers/absence-options.query.ts";
import { absencesQuery } from "./handlers/absences.query.ts";
import { createAddressBlocksQuery } from "./handlers/address-blocks.query.ts";
import { createAddressHistoryQuery } from "./handlers/address-history.query.ts";
import { applyAttemptFeedbackWrite } from "./handlers/apply-attempt-feedback.write.ts";
import { applyMemberPreferenceWrite } from "./handlers/apply-member-preference.write.ts";
import { attemptsByKeysQuery } from "./handlers/attempts-by-keys.query.ts";
import { createAbsenceWrite } from "./handlers/create-absence.write.ts";
import { endAbsenceWrite } from "./handlers/end-absence.write.ts";
import { holdDeliveryWrite } from "./handlers/hold-delivery.write.ts";
import { holdOptionsQuery } from "./handlers/hold-options.query.ts";
import { holdsQuery } from "./handlers/holds.query.ts";
import { liftAddressBlockWrite } from "./handlers/lift-address-block.write.ts";
import { createLogQuery } from "./handlers/log.query.ts";
import { createLookUpAddressWrite } from "./handlers/look-up-address.write.ts";
import { notificationSettingsQuery } from "./handlers/notification-settings.query.ts";
import { optedInUserIdsQuery } from "./handlers/opted-in-user-ids.query.ts";
import { preferencesQuery } from "./handlers/preferences.query.ts";
import { recordMailFeedbackWrite } from "./handlers/record-mail-feedback.write.ts";
import { releaseHoldWrite } from "./handlers/release-hold.write.ts";
import { resubscribeAddressWrite } from "./handlers/resubscribe-address.write.ts";
import { resubscribeUserWrite } from "./handlers/resubscribe-user.write.ts";
import { setPolicyWrite } from "./handlers/set-policy.write.ts";
import { setPreferenceWrite } from "./handlers/set-preference.write.ts";
import { setQuietHoursWrite } from "./handlers/set-quiet-hours.write.ts";
import { teamNotificationSettingsQuery } from "./handlers/team-notification-settings.query.ts";
import {
  unsubscribeAddressPayloadSchema,
  unsubscribeAddressWrite,
} from "./handlers/unsubscribe-address.write.ts";
import { unsubscribePageChromeQuery } from "./handlers/unsubscribe-page-chrome.query.ts";
import { unsubscribePlanQuery } from "./handlers/unsubscribe-plan.query.ts";
import { unsubscribeUserWrite } from "./handlers/unsubscribe-user.write.ts";
import { withdrawWrite } from "./handlers/withdraw.write.ts";
import { DELIVERY_I18N } from "./i18n.ts";
import { createDeliverySendJob, deliveryRenderJob } from "./jobs.ts";
import { type DeliveryFeatureOptions, SEND_RETRIES, SEND_RETRY_DELAY_MS } from "./options.ts";
import { notificationSettingsScreen, teamNotificationSettingsScreen } from "./screens.ts";
import { registerSenderSettings } from "./sender-feature.ts";
import {
  deliveryAbsenceEntity,
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryAttemptsTableMeta,
  deliveryHoldEntity,
  deliveryHoldsTable,
  deliveryProofsTableMeta,
  deliveryQuietHoursEntity,
  deliveryWithdrawalEntity,
  deliveryWithdrawalsTable,
  notificationAddressBlockEntity,
  notificationAddressBlocksTable,
  notificationAddressOptOutEntity,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPolicyEntity,
  notificationPreferenceEntity,
  notificationPreferencesTable,
} from "./tables.ts";

const ATTEMPT_LOG_RETENTION_ESCAPE_HATCH_REASON =
  "prunes delivery attempt events, log rows and proof texts of every tenant";

export function createDeliveryFeature(options?: DeliveryFeatureOptions): FeatureDefinition {
  const resolvedAccess = options?.access ?? access.admin;
  const attemptLogRetentionDays = resolveAttemptLogRetentionDays(options?.attemptLogRetentionDays);
  const collectedMailHours = resolveCollectedMailHours(options?.collectedMailHours);
  return defineFeature("delivery", (r) => {
    r.describe(
      "The notification dispatch core: call `ctx.notify(notificationType, { to, route, data, priority, idempotencyKey })` from any handler to fan out a notification across all registered channels (email, in-app, Slack, Discord, Teams). Inside a write handler the delivery runs after the write has committed (the call returns `{ kind: \"deferred\" }`, a rolled-back write sends nothing); `immediate: true` delivers synchronously and returns `{ kind: \"dispatched\", deliveries }`. It stores per-user channel preferences in the `notification-preference` entity, opt-outs for no-account recipient addresses in `notification-address-opt-out` (keyed by a blind-index hash, never the plaintext address), logs every attempt to `store_delivery_attempts`, and enforces idempotency and rate-limiting \u2014 add `channel-email`, `channel-in-app` or a chat channel on top to actually send anything. Unsubscribe/resubscribe links are served by `createUnsubscribeRoutes({ secret })` mounted via the app's `extraRoutes` at `/api/delivery/unsubscribe` and `/api/delivery/resubscribe`: `GET /unsubscribe?token=` renders a confirmation page (no write), `POST /unsubscribe` performs the opt-out (RFC 8058 one-click, token from the form body or query), `POST /resubscribe` undoes it (JSON `{token}` or form body only, never the query — reachable by a mail-client link prefetcher) — sign links with `signUnsubscribeToken` / `signAddressUnsubscribeToken` using the same secret. `channel-email` sets `List-Unsubscribe` / `List-Unsubscribe-Post` automatically when a message's `data.unsubscribeUrl` points at the unsubscribe route. A notification declared with `unsubscribe: true` gets that link from delivery itself when the service has `unsubscribeLinks` (the `runProdApp` and `runDevApp` option `unsubscribe: { secret }` mounts the routes and wires it; base URL from `auth.publicOrigin`, `auth.mail.baseUrl` or `APP_BASE_URL`): user recipients get a user token, `route` recipients an address token (needs a blind-index key, otherwise no link); a `data.unsubscribeUrl` from the caller wins. `unsubscribe.tenantOrigin: (ctx) => origin | null` points the link at the tenant's own host (subdomain or custom domain, must serve this app's `/api`); null, a throw or a non-https value fall back to the app origin. The token carries the mail's locale, so the confirmation and result pages render in the mail's language. An app serving its own (e.g. legacy) unsubscribe links renders the same result page with `renderUnsubscribeResultPage({ kind, locale })`. To react to a no-account opt-out (e.g. remove the app's own subscriber row), declare `r.job({ name, trigger: { on: DELIVERY_ADDRESS_UNSUBSCRIBED_EVENT }, handler })` on a lane the app consumes: it runs after each committed opt-out, also an idempotent repeat, with `unsubscribeAddressPayloadSchema` (`addressHash`, `notificationType`, `channel`) as payload and the tenant in `ctx.triggeredBy.tenantId`; match the subscriber via `hashUnsubscribeAddress(email)`. Declare `unsubscribeUrl` as an optional template variable if the mail body shows it. A job that sends an opt-in notification (e.g. a daily digest) reads its recipients from the job-only query `delivery:query:opted-in-user-ids` (`{ notificationType, channel }` answers `{ userIds }`): for a notification with a catalog entry every member whose effective setting is not `never`, otherwise only members who switched it on; `explicitOptInOnly: true` restricts a catalog notification to explicit opt-in too.",
    );
    r.uiHints({
      displayLabel: "Notifications \u00b7 Dispatch Core",
      category: "notifications",
      recommended: true,
    });
    r.systemScope();
    // delivery-log's tenantId column has refEntity: "tenant:tenant" (boot-checked).
    r.requires({ features: ["tenant"] });
    // Backing table: the (tenant,user,type,channel) uniqueIndex lives only on the physical table,
    // so the generator would otherwise omit it → duplicate preference rows on concurrent upserts.
    r.entity({ ...notificationPreferenceEntity, backingTable: notificationPreferencesTable });
    r.entity({ ...notificationPolicyEntity, backingTable: notificationPoliciesTable });
    // Same reason as above for the (tenant,addressHash,type,channel) uniqueIndex.
    r.entity({ ...notificationAddressOptOutEntity, backingTable: notificationAddressOptOutsTable });
    r.entity({ ...notificationAddressBlockEntity, backingTable: notificationAddressBlocksTable });
    r.entity({ ...deliveryHoldEntity, backingTable: deliveryHoldsTable });
    r.entity(deliveryQuietHoursEntity);
    // The unique (tenant, subjectKey) index lives only on the physical table, like the opt-outs above.
    r.entity({ ...deliveryWithdrawalEntity, backingTable: deliveryWithdrawalsTable });
    // Projection of the deliveryAttempt stream without r.entity, hence storeTable instead of a read_ entity table.
    r.storeTable(deliveryAttemptsTableMeta, {
      reason: "read_side.delivery_attempt_log_entityless_projection",
    });
    // No entity either: the sealed text of a proof has no stream, the attempt's own stream carries the history.
    r.storeTable(deliveryProofsTableMeta, {
      reason: "read_side.delivery_proof_sealed_text_without_event_stream",
    });
    r.entity({ ...deliveryAbsenceEntity, backingTable: deliveryAbsencesTable });
    registerCollectedMail(r, collectedMailHours, options?.notificationLinkFor);

    // Events-only projection source: "deliveryAttempt" is the aggregate-type on the events-table,
    // but there's no r.entity for it — each attempt is a fresh stream, no CRUD lifecycle.
    // Framework's boot-validator accepts the projection below because at least one apply-key is a
    // registered domain-event (DELIVERY_ATTEMPT_EVENT). recipientAddress is the real PII (email
    // address); recipientId stays plaintext — pseudonymous fk, same line as config.userId.
    // recipientId is nullable (system-triggered sends to non-users), so the address falls back to
    // the tenant key instead of the plaintext it used to be — still shreddable, one tenant wide.
    r.defineEvent("attempt", deliveryAttemptSchema, {
      piiFields: {
        recipientAddress: { personal: { of: "recipientId", whenAbsent: "tenant" } },
      },
      compatibleFingerprints: DELIVERY_ATTEMPT_COMPATIBLE_FINGERPRINTS,
    });

    // Written when the recipient is forgotten: clears the address on the projection row and, being
    // an event, survives a projection rebuild (a plain UPDATE would be undone by the replay).
    r.defineEvent("attempt-address-erased", deliveryAttemptAddressErasedSchema, {
      piiFields: "none",
    });

    r.defineEvent("attempt-feedback", deliveryAttemptFeedbackSchema, { piiFields: "none" });
    r.defineEvent("address-looked-up", addressLookedUpSchema, {
      // Free text of the operator; it names no account, so only the tenant key can cover it.
      piiFields: { reason: { personal: "tenant" } },
    });

    // addressHash is the blind-index hash, never the plaintext address, so the payload carries no PII.
    r.defineEvent("address-unsubscribed", unsubscribeAddressPayloadSchema, {
      piiFields: "none",
    });

    // Inline projection that materialises every delivery attempt into
    // deliveryAttemptsTable. Runs in the SAME transaction as the low-level
    // append(), so callers see their write immediately — no dispatcher
    // drain needed in tests. Chosen over a MultiStreamProjection because
    // delivery-log is a hot read-path for admin/audit UIs that expect
    // read-your-own-write semantics.
    const connectionNameChannels = new Set<string>();
    r.projection({
      name: "delivery-log",
      source: "deliveryAttempt",
      table: deliveryAttemptsTable,
      apply: {
        [DELIVERY_ATTEMPT_EVENT]: async (event, tx) => {
          const payload = event.payload as DeliveryAttemptPayload; // @cast-boundary engine-payload
          const stored = await fetchOne<StoredAttemptState>(tx, deliveryAttemptsTable, {
            id: event.aggregateId,
          });
          const { insert, update } = attemptRowWrite(connectionNameChannels, payload, stored);
          await upsertByPk(
            tx,
            deliveryAttemptsTable,
            {
              ...insert,
              id: event.aggregateId,
              tenantId: event.tenantId,
              createdAt: event.createdAt,
            },
            update,
          );
        },
        [DELIVERY_ATTEMPT_FEEDBACK_EVENT]: async (event, tx) => {
          const { outcome } = deliveryAttemptFeedbackSchema.parse(event.payload);
          await updateMany(tx, deliveryAttemptsTable, feedbackRowChange(outcome), {
            id: event.aggregateId,
          });
        },
        [DELIVERY_ATTEMPT_ADDRESS_ERASED_EVENT]: async (event, tx) => {
          await updateMany(
            tx,
            deliveryAttemptsTable,
            { recipientAddress: null },
            { id: event.aggregateId },
          );
        },
      },
    });

    // Connection-name channels address a configured connection, not a person, so they stay unmasked.
    r.extendsRegistrar(DELIVERY_CHANNEL_EXTENSION, {
      onRegister: (channelName, channelOptions) =>
        rememberConnectionNameChannel(connectionNameChannels, channelName, channelOptions),
    });

    // Only drains render jobs queued before the single send job existed; nothing dispatches it anymore.
    r.job({
      name: DeliveryJobNames.render,
      trigger: { manual: true },
      retries: 3,
      backoff: "exponential",
      handler: deliveryRenderJob,
    });

    // One job for queued-mode channels: it renders (when the channel has render()) and sends.
    // Dispatched explicitly from the delivery-service, hence manual trigger.
    r.job({
      name: DeliveryJobNames.send,
      trigger: { manual: true },
      // A push device the provider reports as unregistered is removed; the app registers it again on its next start.
      irreversibleWithoutEntryHandler: "rebuildable-derived-data",
      // A hold or quiet hours defer the job every 10 minutes: 1100 deferrals cover about 7 days.
      maxDefers: 1100,
      retries: SEND_RETRIES,
      // A login code waits seconds on a blip, a short provider outage is still outlasted.
      backoff: { type: "exponential", delayMs: options?.sendRetryDelayMs ?? SEND_RETRY_DELAY_MS },
      handler: createDeliverySendJob(options?.notificationLinkFor),
    });

    // Also registered with the attempt log kept for good: the sealed texts of proofs still expire.
    r.job({
      name: DeliveryJobNames.attemptLogRetention,
      trigger: { maintenance: true },
      concurrency: "skip",
      escapeHatch: { reason: ATTEMPT_LOG_RETENTION_ESCAPE_HATCH_REASON, grants: ["unsafeRaw"] },
      handler: (_payload, ctx) => pruneDeliveryHistory(ctx, attemptLogRetentionDays),
    });
    const handlers = {
      setPreference: r.writeHandler(setPreferenceWrite),
      setPolicy: r.writeHandler(setPolicyWrite),
      setQuietHours: r.writeHandler(setQuietHoursWrite),
      applyMemberPreference: r.writeHandler(applyMemberPreferenceWrite),
      unsubscribeAddress: r.writeHandler(unsubscribeAddressWrite),
      unsubscribeUser: r.writeHandler(unsubscribeUserWrite),
      resubscribeAddress: r.writeHandler(resubscribeAddressWrite),
      resubscribeUser: r.writeHandler(resubscribeUserWrite),
      recordMailFeedback: r.writeHandler(recordMailFeedbackWrite),
      applyAttemptFeedback: r.writeHandler(applyAttemptFeedbackWrite),
      liftAddressBlock: r.writeHandler(liftAddressBlockWrite),
      lookUpAddress: r.writeHandler(createLookUpAddressWrite(resolvedAccess)),
      holdDelivery: r.writeHandler(holdDeliveryWrite),
      releaseHold: r.writeHandler(releaseHoldWrite),
      withdraw: r.writeHandler(withdrawWrite),
      createAbsence: r.writeHandler(createAbsenceWrite),
      endAbsence: r.writeHandler(endAbsenceWrite),
    };
    const queries = {
      log: r.queryHandler(createLogQuery(resolvedAccess, options?.notificationSubjectFor)),
      preferences: r.queryHandler(preferencesQuery),
      notificationSettings: r.queryHandler(notificationSettingsQuery),
      teamNotificationSettings: r.queryHandler(teamNotificationSettingsQuery),
      attemptsByKeys: r.queryHandler(attemptsByKeysQuery),
      optedInUserIds: r.queryHandler(optedInUserIdsQuery),
      unsubscribePageChrome: r.queryHandler(unsubscribePageChromeQuery),
      unsubscribePlan: r.queryHandler(unsubscribePlanQuery),
      addressBlocks: r.queryHandler(createAddressBlocksQuery(resolvedAccess)),
      holds: r.queryHandler(holdsQuery),
      addressHistory: r.queryHandler(createAddressHistoryQuery(resolvedAccess)),
      holdOptions: r.queryHandler(holdOptionsQuery),
      absences: r.queryHandler(absencesQuery),
      absenceOptions: r.queryHandler(absenceOptionsQuery),
      absenceDefaults: r.queryHandler(absenceDefaultsQuery),
    };

    r.screen(notificationSettingsScreen);
    r.screen(teamNotificationSettingsScreen);
    registerSenderSettings(r);
    registerAbsenceScreens(r);
    registerDeliveryAdminScreens(r, resolvedAccess, options ?? {});

    r.translations({ keys: DELIVERY_I18N });

    return { handlers, queries };
  });
}
