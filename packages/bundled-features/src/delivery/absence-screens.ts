import {
  type ActionFormScreenDefinition,
  type FeatureRegistrar,
  i18nKey,
  MAX_LIST_LIMIT,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { DeliveryHandlers, DeliveryQueries, DeliveryScreens } from "./constants.ts";

const MEMBER_ACCESS = {
  openToAll: {
    reason:
      "every member of the tenant opens the list; the queries show the team leader all absences " +
      "and every other member only their own",
  },
} as const;

function absencesScreen(): ProjectionListScreenDefinition {
  return {
    id: DeliveryScreens.absences,
    type: "projectionList",
    query: DeliveryQueries.absences,
    notice: { text: i18nKey("delivery.absence.notice"), tone: "info" },
    columns: [
      { field: "personName", label: i18nKey("delivery.absence.col.person"), cardTitle: true },
      { field: "substituteName", label: i18nKey("delivery.absence.col.substitute") },
      {
        field: "startsOn",
        label: i18nKey("delivery.absence.col.from"),
        hideOnNarrow: true,
        renderer: { format: "date" },
      },
      {
        field: "endsOn",
        label: i18nKey("delivery.absence.col.to"),
        hideOnNarrow: true,
        renderer: { format: "date" },
      },
      { field: "stateText", label: i18nKey("delivery.absence.col.state"), narrowInline: true },
    ],
    toolbarActions: [
      {
        kind: "drawer",
        id: "enter",
        label: i18nKey("delivery.absence.enter"),
        screen: DeliveryScreens.absenceForm,
      },
    ],
    rowActions: [
      {
        kind: "writeHandler",
        id: "end",
        label: i18nKey("delivery.absence.end"),
        handler: DeliveryHandlers.endAbsence,
        payload: { pick: ["id"] },
        confirm: { key: "delivery.absence.end.confirm", params: {} },
        confirmLabel: i18nKey("delivery.absence.end"),
        successMessage: i18nKey("delivery.absence.end.done"),
        visible: { field: "canEnd", eq: true },
      },
    ],
    pagination: "infinite",
    pageSize: MAX_LIST_LIMIT,
    emptyState: {
      title: i18nKey("delivery.absence.empty.title"),
      description: i18nKey("delivery.absence.empty.hint"),
    },
    access: MEMBER_ACCESS,
    dormant: true,
  };
}

function absenceFormScreen(): ActionFormScreenDefinition {
  return {
    id: DeliveryScreens.absenceForm,
    type: "actionForm",
    handler: DeliveryHandlers.createAbsence,
    load: { query: DeliveryQueries.absenceDefaults, singleton: true },
    fields: {
      userId: {
        type: "select",
        options: [],
        required: true,
        optionsQuery: DeliveryQueries.absenceOptions,
        optionsQueryPayload: { kind: "person" },
      },
      substituteUserId: {
        type: "select",
        options: [],
        required: true,
        optionsQuery: DeliveryQueries.absenceOptions,
        optionsQueryPayload: { kind: "substitute", userId: { field: "userId" } },
      },
      startsOn: { type: "date", required: true },
      endsOn: { type: "date", required: true },
    },
    layout: { sections: [{ fields: ["userId", "substituteUserId", "startsOn", "endsOn"] }] },
    fieldLabels: {
      userId: i18nKey("delivery.absence.field.userId"),
      substituteUserId: i18nKey("delivery.absence.field.substituteUserId"),
      startsOn: i18nKey("delivery.absence.field.startsOn"),
      endsOn: i18nKey("delivery.absence.field.endsOn"),
    },
    fieldDescriptions: {
      startsOn: i18nKey("delivery.absence.help.startsOn"),
      substituteUserId: i18nKey("delivery.absence.help.substituteUserId"),
      endsOn: i18nKey("delivery.absence.help.endsOn"),
    },
    submitLabel: i18nKey("delivery.absence.submit"),
    successMessage: i18nKey("delivery.absence.done"),
    redirect: DeliveryScreens.absences,
    cancelInDrawer: true,
    access: MEMBER_ACCESS,
    dormant: true,
  };
}

// Menu entries belong to the app, which places the list next to the notification settings.
export function registerAbsenceScreens(r: FeatureRegistrar): void {
  r.screen(absencesScreen());
  r.screen(absenceFormScreen());
}
