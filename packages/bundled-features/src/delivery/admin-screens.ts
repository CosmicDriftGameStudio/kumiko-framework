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
import { DELIVERY_HISTORY_COLUMNS, DELIVERY_LOG_COLUMNS } from "./log-columns.ts";

type AdminScreenOptions = {
  readonly access: readonly string[];
  readonly adminArea: AdminNavArea | undefined;
};

const LOG_NAV = "delivery:nav:delivery-log";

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
  r.screen(logScreen(options.access));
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
    screen: `delivery:screen:${DeliveryScreens.blockedAddresses}`,
    parent: LOG_NAV,
    order: 41,
    adminArea: options.adminArea,
  });
  r.nav({
    id: "delivery-holds",
    label: "delivery:nav.holds",
    icon: "clipboard-list",
    screen: `delivery:screen:${DeliveryScreens.holds}`,
    parent: LOG_NAV,
    order: 42,
    adminArea: options.adminArea,
  });
}
