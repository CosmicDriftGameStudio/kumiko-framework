import {
  type ActionFormScreenDefinition,
  type AdminNavArea,
  access,
  type FeatureRegistrar,
  i18nKey,
  MAX_LIST_LIMIT,
  type ProjectionDetailScreenDefinition,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { DeliveryHandlers, DeliveryQueries, DeliveryScreens } from "./constants.ts";
import { createProofDetailQuery } from "./handlers/proof-detail.query.ts";
import { DELIVERY_HISTORY_COLUMNS, DELIVERY_LOG_COLUMNS } from "./log-columns.ts";
import type { NotificationLinkFor } from "./notification-link.ts";
import type { NotificationSubjectFor } from "./notification-subject.ts";
import {
  PROOF_DETAIL_QUERY,
  PROOF_DETAIL_SCREEN_ID,
  PROOF_NOTE_CELL_COMPONENT,
  PROOF_PRINT_ACTION,
  PROOF_STATUS_FILTER_NOT_ARRIVED,
  PROOF_TEXT_CELL_COMPONENT,
} from "./web/proof-names.ts";

type AdminScreenOptions = {
  readonly access: readonly string[];
  readonly adminArea: AdminNavArea | undefined;
  readonly notificationLinkFor: NotificationLinkFor | undefined;
  readonly notificationSubjectFor: NotificationSubjectFor | undefined;
};

const LIFT_ACTION = {
  kind: "writeHandler",
  id: "lift",
  label: i18nKey("delivery.address.lift"),
  handler: DeliveryHandlers.liftAddressBlock,
  payload: { pick: ["addressHash", "tenantId"] },
  confirm: { key: "delivery.address.lift.confirm", params: { workspace: "tenantName" } },
  confirmLabel: i18nKey("delivery.address.lift"),
  successMessage: i18nKey("delivery.address.lift.done"),
  visible: { field: "canLift", eq: true },
} as const;

function logScreen(roles: readonly string[]): ProjectionListScreenDefinition {
  return {
    id: DeliveryScreens.log,
    type: "projectionList",
    query: DeliveryQueries.log,
    columns: DELIVERY_LOG_COLUMNS,
    // Cursor-based paging: the attempts table id is an event-stream aggregate id, so offset
    // paging has no cheap query-side implementation; log.query.ts supports cursor/limit/sort.
    pagination: "infinite",
    defaultSort: { field: "createdAt", dir: "desc" },
    searchable: true,
    searchPlaceholder: i18nKey("delivery.log.search"),
    table: { columnPicker: true },
    facets: [
      {
        type: "select",
        field: "status",
        label: i18nKey("delivery.log.facet.result"),
        display: "chips",
        options: [
          {
            value: PROOF_STATUS_FILTER_NOT_ARRIVED,
            label: i18nKey("delivery.log.facet.notArrived"),
            tone: "negative",
          },
          { value: "sent", label: i18nKey("delivery.status.sent") },
          { value: "queued", label: i18nKey("delivery.status.queued") },
        ],
      },
      {
        type: "dateRange",
        field: "createdAt",
        label: i18nKey("delivery.log.facet.when"),
        params: { from: "from", to: "to" },
      },
    ],
    rowActions: [
      {
        kind: "navigate",
        id: "open-proof",
        label: i18nKey("delivery.log.openProof"),
        screen: PROOF_DETAIL_SCREEN_ID,
        entityId: "id",
        rowClick: true,
        visible: { field: "canOpenProof", eq: true },
      },
    ],
    toolbarActions: [
      {
        kind: "drawer",
        id: "search-by-address",
        label: i18nKey("delivery.log.searchByAddress"),
        screen: DeliveryScreens.lookUpAddress,
      },
    ],
    access: { roles },
  };
}

const NOTE_RENDERER = { react: { __component: PROOF_NOTE_CELL_COMPONENT } } as const;
const TEXT_RENDERER = { react: { __component: PROOF_TEXT_CELL_COMPONENT } } as const;

// One delivery in full: what it was, to whom, what became of it, and (while kept) what it said.
function proofDetailScreen(roles: readonly string[]): ProjectionDetailScreenDefinition {
  return {
    id: PROOF_DETAIL_SCREEN_ID,
    type: "projectionDetail",
    query: PROOF_DETAIL_QUERY,
    listScreenId: DeliveryScreens.log,
    header: { title: "heading", subtitle: "subline" },
    layout: {
      sectionStyle: "cards",
      sections: [
        {
          visibleWhen: { field: "hasNextStep", eq: true },
          fields: [{ field: "nextStepNote", renderer: NOTE_RENDERER }],
        },
        {
          title: i18nKey("delivery.proof.section.send"),
          width: "half",
          fields: [
            "tenantName",
            "typeLabel",
            "recipientLabel",
            { field: "address", visible: { field: "hasAddress", eq: true } },
            "whenText",
            {
              field: "onBehalfNote",
              renderer: NOTE_RENDERER,
              visible: { field: "isOnBehalf", eq: true },
            },
            {
              field: "subjectNote",
              renderer: NOTE_RENDERER,
              visible: { field: "hasSubject", eq: true },
            },
            "asOfText",
          ],
        },
        {
          title: i18nKey("delivery.proof.section.known"),
          width: "half",
          fields: [
            { field: "stepSent", renderer: NOTE_RENDERER },
            {
              field: "stepAccepted",
              renderer: NOTE_RENDERER,
              visible: { field: "wasSent", eq: true },
            },
            {
              field: "stepBounced",
              renderer: NOTE_RENDERER,
              visible: { field: "wasSent", eq: true },
            },
            {
              field: "notReadNote",
              renderer: NOTE_RENDERER,
              visible: { field: "wasSent", eq: true },
            },
            { field: "keepNote", renderer: NOTE_RENDERER },
          ],
        },
        {
          visibleWhen: { field: "hasContent", eq: true },
          fields: [{ field: "text", renderer: TEXT_RENDERER }],
        },
      ],
    },
    fieldLabels: {
      tenantName: i18nKey("delivery.proof.field.tenant"),
      typeLabel: i18nKey("delivery.proof.field.kind"),
      recipientLabel: i18nKey("delivery.log.col.recipient"),
      address: i18nKey("delivery.proof.field.address"),
      whenText: i18nKey("delivery.proof.field.when"),
      asOfText: i18nKey("delivery.proof.field.asOf"),
      onBehalfNote: i18nKey("delivery.proof.field.onBehalf"),
      subjectNote: i18nKey("delivery.proof.field.subject"),
      stepSent: i18nKey("delivery.proof.field.stepSent"),
      stepAccepted: i18nKey("delivery.proof.field.stepAccepted"),
      stepBounced: i18nKey("delivery.proof.field.stepBounced"),
      notReadNote: i18nKey("delivery.proof.field.read"),
      nextStepNote: i18nKey("delivery.proof.field.nextStep"),
      text: i18nKey("delivery.proof.field.text"),
      keepNote: i18nKey("delivery.proof.field.keep"),
    },
    actions: [
      {
        kind: "navigate",
        id: "view-address",
        label: i18nKey("delivery.proof.viewAddress"),
        screen: DeliveryScreens.addressHistory,
        entityId: "addressHash",
        visible: { field: "canViewAddress", eq: true },
      },
      {
        kind: "clientAction",
        id: "print",
        label: i18nKey("delivery.proof.print"),
        action: PROOF_PRINT_ACTION,
        icon: "printer",
        style: "secondary",
      },
    ],
    access: { roles },
    dormant: true,
  };
}

function searchScreen(roles: readonly string[]): ActionFormScreenDefinition {
  return {
    id: DeliveryScreens.lookUpAddress,
    type: "actionForm",
    handler: DeliveryHandlers.lookUpAddress,
    fields: {
      address: { type: "text", required: true, maxLength: 320 },
      reason: { type: "text", required: true, maxLength: 200 },
    },
    layout: { sections: [{ fields: [{ field: "address", icon: "mail" }, "reason"] }] },
    fieldLabels: {
      address: i18nKey("delivery.search.field.address"),
      reason: i18nKey("delivery.search.field.reason"),
    },
    fieldDescriptions: { reason: i18nKey("delivery.search.help.reason") },
    submitLabel: i18nKey("delivery.search.submit"),
    redirect: { screen: DeliveryScreens.addressHistory, idFrom: "addressHash" },
    cancelInDrawer: true,
    access: { roles },
    dormant: true,
  };
}

function historyScreen(roles: readonly string[]): ProjectionDetailScreenDefinition {
  return {
    id: DeliveryScreens.addressHistory,
    type: "projectionDetail",
    query: DeliveryQueries.addressHistory,
    listScreenId: DeliveryScreens.log,
    header: {
      title: "title",
      subtitle: "subtitle",
      status: "state",
      statusFormat: { format: "enumOption", keyPrefix: "delivery.address.state." },
      statusTones: { reachable: "ok", blocked: "bad" },
    },
    layout: {
      sections: [
        {
          id: "blocks",
          kind: "relatedList",
          title: i18nKey("delivery.address.blocks.title"),
          query: DeliveryQueries.addressBlocks,
          parentParam: "addressHash",
          columns: [
            {
              field: "tenantId",
              label: i18nKey("delivery.log.col.tenantId"),
              refEntity: "tenant:tenant",
              refLabelField: "name",
            },
            {
              field: "blockedAt",
              label: i18nKey("delivery.address.blocks.since"),
              renderer: { format: "timestamp" },
            },
          ],
          rowActions: [LIFT_ACTION],
          visibleWhen: { field: "state", eq: "blocked" },
        },
        {
          id: "attempts",
          kind: "relatedList",
          title: i18nKey("delivery.address.attempts.title"),
          query: DeliveryQueries.log,
          parentParam: "addressHash",
          columns: DELIVERY_HISTORY_COLUMNS,
          emptyState: { title: i18nKey("delivery.address.attempts.empty") },
          readOnly: true,
        },
      ],
    },
    access: { roles },
    dormant: true,
  };
}

function blockedScreen(roles: readonly string[]): ProjectionListScreenDefinition {
  return {
    id: DeliveryScreens.blockedAddresses,
    type: "projectionList",
    query: DeliveryQueries.addressBlocks,
    notice: { text: i18nKey("delivery.blocked.notice"), tone: "info" },
    columns: [
      { field: "recipientLabel", label: i18nKey("delivery.blocked.col.recipient") },
      { field: "recipient", label: i18nKey("delivery.blocked.col.address"), hideOnNarrow: true },
      {
        field: "tenantId",
        label: i18nKey("delivery.log.col.tenantId"),
        refEntity: "tenant:tenant",
        refLabelField: "name",
        hideOnNarrow: true,
      },
      {
        field: "blockedAt",
        label: i18nKey("delivery.blocked.col.since"),
        renderer: { format: "timestamp" },
      },
    ],
    pagination: "infinite",
    rowActions: [
      {
        kind: "navigate",
        id: "open",
        label: i18nKey("delivery.blocked.open"),
        screen: DeliveryScreens.addressHistory,
        entityId: "addressHash",
        rowClick: true,
      },
      LIFT_ACTION,
    ],
    emptyState: {
      title: i18nKey("delivery.blocked.empty.title"),
      description: i18nKey("delivery.blocked.empty.hint"),
    },
    access: { roles },
  };
}

function holdsScreen(): ProjectionListScreenDefinition {
  return {
    id: DeliveryScreens.holds,
    type: "projectionList",
    query: DeliveryQueries.holds,
    notice: { text: i18nKey("delivery.holds.notice"), tone: "info" },
    columns: [
      {
        field: "what",
        label: i18nKey("delivery.holds.col.what"),
        cardTitle: true,
        multiline: true,
      },
      {
        field: "where",
        label: i18nKey("delivery.holds.col.where"),
        multiline: true,
      },
      {
        field: "reasonText",
        label: i18nKey("delivery.holds.col.reason"),
        multiline: true,
      },
      {
        field: "insertedAt",
        label: i18nKey("delivery.holds.col.since"),
        hideOnNarrow: true,
        renderer: { format: "timestamp" },
      },
      {
        field: "waitingText",
        label: i18nKey("delivery.holds.col.waiting"),
        narrowInline: true,
      },
      {
        field: "state",
        label: i18nKey("delivery.holds.col.state"),
        narrowInline: true,
        renderer: {
          format: "enumOption",
          keyPrefix: "delivery.hold.state.",
          tones: { active: "warn", "released-send": "ok", "released-discard": "neutral" },
        },
      },
    ],
    toolbarActions: [
      {
        kind: "drawer",
        id: "hold",
        label: i18nKey("delivery.holds.hold"),
        screen: DeliveryScreens.holdForm,
      },
    ],
    rowActions: [
      {
        kind: "writeHandler",
        id: "send",
        label: i18nKey("delivery.holds.send"),
        handler: DeliveryHandlers.releaseHold,
        payload: { map: { id: "id", mode: "sendMode" } },
        confirm: {
          key: "delivery.holds.send.confirm",
          params: { what: "what", where: "where", waiting: "waiting" },
        },
        visible: { field: "state", eq: "active" },
      },
      {
        kind: "writeHandler",
        id: "discard",
        label: i18nKey("delivery.holds.discard"),
        handler: DeliveryHandlers.releaseHold,
        payload: { map: { id: "id", mode: "discardMode" } },
        confirm: {
          key: "delivery.holds.discard.confirm",
          params: { what: "what", where: "where", waiting: "waiting" },
        },
        style: "danger",
        visible: { field: "state", eq: "active" },
      },
    ],
    // Both ways out stay visible: after wrong content, discarding is the right one.
    rowActionMode: "inline",
    pagination: false,
    pageSize: MAX_LIST_LIMIT,
    emptyState: {
      title: i18nKey("delivery.holds.empty.title"),
      description: i18nKey("delivery.holds.empty.hint"),
    },
    access: { roles: access.systemAdmin },
  };
}

function holdFormScreen(): ActionFormScreenDefinition {
  return {
    id: DeliveryScreens.holdForm,
    type: "actionForm",
    handler: DeliveryHandlers.holdDelivery,
    fields: {
      everything: { type: "boolean", default: false },
      heldTenantId: {
        type: "reference",
        entity: "tenant:tenant",
        labelField: "name",
        visibleWhen: { field: "everything", ne: true },
      },
      channel: {
        type: "select",
        options: [],
        optionsQuery: DeliveryQueries.holdOptions,
        optionsQueryPayload: { kind: "channel" },
        visibleWhen: { field: "everything", ne: true },
      },
      notificationType: {
        type: "select",
        options: [],
        optionsQuery: DeliveryQueries.holdOptions,
        optionsQueryPayload: { kind: "message" },
        visibleWhen: { field: "everything", ne: true },
      },
      reason: { type: "text", required: true, maxLength: 200 },
    },
    layout: {
      sections: [
        {
          fields: [
            "everything",
            { field: "heldTenantId", emptyLabel: i18nKey("delivery.holdForm.unrestricted") },
            { field: "channel", emptyLabel: i18nKey("delivery.holdForm.unrestricted") },
            { field: "notificationType", emptyLabel: i18nKey("delivery.holdForm.unrestricted") },
            "reason",
          ],
        },
      ],
    },
    fieldLabels: {
      everything: i18nKey("delivery.holdForm.field.everything"),
      heldTenantId: i18nKey("delivery.holdForm.field.heldTenantId"),
      channel: i18nKey("delivery.holdForm.field.channel"),
      notificationType: i18nKey("delivery.holdForm.field.notificationType"),
      reason: i18nKey("delivery.holdForm.field.reason"),
    },
    fieldDescriptions: {
      everything: i18nKey("delivery.holdForm.help.everything"),
      reason: i18nKey("delivery.holdForm.help.reason"),
    },
    submitLabel: i18nKey("delivery.holdForm.submit"),
    successMessage: i18nKey("delivery.holdForm.done"),
    redirect: DeliveryScreens.holds,
    cancelInDrawer: true,
    access: { roles: access.systemAdmin },
    dormant: true,
  };
}

export function registerDeliveryAdminScreens(
  r: FeatureRegistrar,
  options: AdminScreenOptions,
): void {
  r.queryHandler(
    createProofDetailQuery(options.access, {
      linkFor: options.notificationLinkFor,
      subjectFor: options.notificationSubjectFor,
    }),
  );
  r.screen(logScreen(options.access));
  r.screen(proofDetailScreen(options.access));
  r.screen(searchScreen(options.access));
  r.screen(historyScreen(options.access));
  r.screen(blockedScreen(options.access));
  r.screen(holdsScreen());
  r.screen(holdFormScreen());
  r.nav({
    id: "delivery-log",
    label: "delivery:nav.deliveryLog",
    icon: "send",
    screen: "delivery:screen:delivery-log",
    order: 40,
    adminArea: options.adminArea,
  });
  r.nav({
    id: "delivery-blocked",
    label: "delivery:nav.blockedAddresses",
    icon: "list",
    screen: "delivery:screen:delivery-blocked-addresses",
    parent: "delivery:nav:delivery-log",
    order: 41,
    adminArea: options.adminArea,
  });
  r.nav({
    id: "delivery-holds",
    label: "delivery:nav.holds",
    icon: "clipboard-list",
    screen: "delivery:screen:delivery-holds",
    parent: "delivery:nav:delivery-log",
    order: 42,
    adminArea: options.adminArea,
  });
}
