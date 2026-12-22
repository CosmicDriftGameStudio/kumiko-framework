import {
  type ActionFormScreenDefinition,
  access,
  type FeatureRegistrar,
  i18nKey,
  type ProjectionDetailScreenDefinition,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { PROOF_PRINT_ACTION } from "../delivery/index.ts";
import {
  type BROADCASTS_FEATURE,
  BroadcastHandlers,
  BroadcastLimits,
  BroadcastQueries,
  BroadcastReach,
  BroadcastScope,
  BroadcastScreens,
  BroadcastState,
  broadcastScreenQn,
  LIST_PAGE_SIZE,
  RECIPIENT_PAGE_SIZE,
} from "./constants.ts";

const operator = { roles: access.systemAdmin };
const idAndVersion = { map: { id: "id", version: "version" } } as const;
const contentFields = [
  "subject",
  "text",
  "linkUrl",
  "linkLabel",
  "reach",
  "scope",
  "chosenTenantIds",
  "sendAt",
] as const;

function contentForm(
  id: string,
  handler: string,
  extra: Pick<ActionFormScreenDefinition, "load" | "listScreenId">,
): ActionFormScreenDefinition {
  const isChange = handler === BroadcastHandlers.change;
  return {
    id,
    type: "actionForm",
    handler,
    fields: {
      ...(isChange && {
        id: { type: "text", required: true },
        version: { type: "number", required: true },
      }),
      subject: { type: "text", required: true, maxLength: BroadcastLimits.subjectMax },
      text: { type: "longText", required: true, maxLength: BroadcastLimits.textMax },
      linkUrl: { type: "text", maxLength: BroadcastLimits.linkUrlMax },
      linkLabel: { type: "text", maxLength: BroadcastLimits.linkLabelMax },
      reach: {
        type: "select",
        required: true,
        default: BroadcastReach.leaders,
        options: [BroadcastReach.leaders, BroadcastReach.allMembers],
      },
      scope: {
        type: "select",
        required: true,
        default: BroadcastScope.all,
        options: [BroadcastScope.all, BroadcastScope.chosen],
      },
      chosenTenantIds: {
        type: "multiSelect",
        options: [],
        optionsQuery: BroadcastQueries.tenantOptions,
        visibleWhen: { field: "scope", eq: BroadcastScope.chosen },
      },
      sendAt: { type: "timestamp" },
    },
    layout: {
      sections: [
        ...(isChange
          ? [
              {
                fields: [
                  { field: "id", visible: false },
                  { field: "version", visible: false },
                ],
              },
            ]
          : []),
        { fields: ["subject", "text", "linkUrl", "linkLabel"] },
        { fields: ["reach", "scope", "chosenTenantIds", "sendAt"] },
      ],
    },
    ...(isChange && { summary: { title: i18nKey("broadcasts.form.changeNotice") } }),
    fieldLabels: Object.fromEntries(
      contentFields.map((field) => [field, i18nKey(`broadcasts.form.field.${field}`)]),
    ),
    fieldDescriptions: {
      text: i18nKey("broadcasts.form.help.text"),
      linkUrl: i18nKey("broadcasts.form.help.linkUrl"),
      reach: i18nKey("broadcasts.form.help.reach"),
      sendAt: i18nKey("broadcasts.form.help.sendAt"),
    },
    submitLabel: i18nKey(
      isChange ? "broadcasts.form.submitChange" : "broadcasts.form.submitCreate",
    ),
    successMessage: i18nKey("broadcasts.form.saved"),
    redirect: BroadcastScreens.list,
    cancelInDrawer: true,
    access: operator,
    dormant: true,
    ...extra,
  };
}

function reasonForm(
  id: string,
  handler: string,
  field: "note" | "reason",
): ActionFormScreenDefinition {
  return {
    id,
    type: "actionForm",
    handler,
    fields: {
      id: { type: "text", required: true },
      // Stop is not versioned: the handler re-reads and retries by itself.
      ...(field === "note" && { version: { type: "number", required: true } }),
      [field]: {
        type: "text",
        required: true,
        minLength: BroadcastLimits.reasonMin,
        maxLength: BroadcastLimits.reasonMax,
      },
    },
    layout: {
      sections: [
        {
          fields: [
            { field: "id", visible: false },
            ...(field === "note" ? [{ field: "version", visible: false }] : []),
            field,
          ],
        },
      ],
    },
    fieldLabels: { [field]: i18nKey(`broadcasts.${field}Form.field`) },
    fieldDescriptions: { [field]: i18nKey(`broadcasts.${field}Form.help`) },
    submitLabel: i18nKey(`broadcasts.${field}Form.submit`),
    successMessage: i18nKey(`broadcasts.${field}Form.done`),
    redirect: BroadcastScreens.list,
    cancelInDrawer: true,
    access: operator,
    dormant: true,
  };
}

const STATE_TONES = {
  [BroadcastState.draft]: "neutral",
  [BroadcastState.inReview]: "warn",
  [BroadcastState.approved]: "accent",
  [BroadcastState.sending]: "accent",
  [BroadcastState.stopped]: "bad",
  [BroadcastState.done]: "ok",
  [BroadcastState.cancelled]: "neutral",
} as const;

const STATE_OPTIONS = Object.values(BroadcastState).map((value) => ({
  value,
  label: i18nKey(`broadcasts.state.${value}`),
}));

function listScreen(): ProjectionListScreenDefinition {
  return {
    id: BroadcastScreens.list,
    type: "projectionList",
    query: BroadcastQueries.list,
    notice: { text: i18nKey("broadcasts.list.notice"), tone: "info" },
    defaultSort: { field: "insertedAt", dir: "desc" },
    searchable: true,
    searchPlaceholder: i18nKey("broadcasts.list.search"),
    facets: [
      {
        type: "select",
        field: "state",
        label: i18nKey("broadcasts.list.facet.state"),
        display: "chips",
        options: STATE_OPTIONS,
      },
      {
        type: "dateRange",
        field: "insertedAt",
        label: i18nKey("broadcasts.list.facet.when"),
        params: { from: "from", to: "to" },
      },
    ],
    columns: [
      { field: "subject", label: i18nKey("broadcasts.list.col.subject"), cardTitle: true },
      {
        field: "state",
        label: i18nKey("broadcasts.list.col.state"),
        narrowInline: true,
        renderer: { format: "enumOption", keyPrefix: "broadcasts.state.", tones: STATE_TONES },
      },
      {
        field: "recipientsText",
        label: i18nKey("broadcasts.list.col.recipients"),
        hideOnNarrow: true,
      },
      { field: "whenText", label: i18nKey("broadcasts.list.col.when"), hideOnNarrow: true },
      {
        field: "insertedAt",
        label: i18nKey("broadcasts.list.col.written"),
        renderer: { format: "timestamp" },
        hideOnNarrow: true,
      },
      {
        field: "resultText",
        label: i18nKey("broadcasts.list.col.result"),
        multiline: true,
      },
    ],
    toolbarActions: [
      {
        kind: "navigate",
        id: "new",
        label: i18nKey("broadcasts.list.new"),
        screen: BroadcastScreens.form,
        style: "primary",
      },
    ],
    rowActions: [
      {
        kind: "navigate",
        id: "open",
        label: i18nKey("broadcasts.list.open"),
        screen: BroadcastScreens.detail,
        entityId: "id",
        rowClick: true,
      },
    ],
    pageSize: LIST_PAGE_SIZE,
    emptyState: {
      title: i18nKey("broadcasts.list.empty.title"),
      description: i18nKey("broadcasts.list.empty.hint"),
    },
    access: operator,
  };
}

function detailScreen(): ProjectionDetailScreenDefinition {
  const field = (name: string) => i18nKey(`broadcasts.detail.field.${name}`);
  const section = (name: string) => i18nKey(`broadcasts.detail.section.${name}`);
  return {
    id: BroadcastScreens.detail,
    type: "projectionDetail",
    query: BroadcastQueries.detail,
    header: {
      title: "subject",
      status: "state",
      statusFormat: { format: "enumOption", keyPrefix: "broadcasts.state." },
      statusTones: STATE_TONES,
    },
    layout: {
      sectionStyle: "cards",
      // Every card has the same width, so the edges line up whatever a state shows or hides.
      sections: [
        // What happened comes first: who stopped or rejected it, when, and why.
        {
          visibleWhen: { field: "stoppedText", ne: "" },
          columns: 3,
          fields: [
            "stoppedText",
            "stopReason",
            { field: "stoppedResultText", visible: { field: "stoppedResultText", ne: "" } },
            { field: "nextStepText", span: 3, visible: { field: "nextStepText", ne: "" } },
          ],
        },
        {
          visibleWhen: { field: "rejectionNote", ne: "" },
          columns: 3,
          fields: ["rejectedText", { field: "rejectionNote", span: 2 }],
        },
        {
          visibleWhen: { field: "approveBlockedText", ne: "" },
          columns: 3,
          fields: [{ field: "approveBlockedText", span: 3 }],
        },
        {
          visibleWhen: { field: "secondAdminNote", ne: "" },
          columns: 3,
          fields: [{ field: "secondAdminNote", span: 3 }],
        },
        {
          title: section("approval"),
          visibleWhen: { field: "isInReview", eq: true },
          columns: 3,
          fields: [{ field: "approveConfirm", span: 3 }],
        },
        {
          title: section("text"),
          columns: 3,
          fields: [
            { field: "subject", span: 3 },
            { field: "previewText", span: 3 },
          ],
        },
        {
          title: section("recipients"),
          columns: 3,
          fields: [
            "countText",
            "reachText",
            "whenText",
            "tenantsText",
            { field: "excludedText", span: 2, visible: { field: "excludedText", ne: "" } },
          ],
        },
        {
          title: section("result"),
          visibleWhen: { field: "hasResults", eq: true },
          columns: 3,
          fields: [{ field: "resultText", span: 3 }],
        },
        {
          title: section("history"),
          columns: 3,
          fields: [
            "writtenText",
            { field: "submittedText", visible: { field: "submittedText", ne: "" } },
            { field: "approvedText", visible: { field: "approvedText", ne: "" } },
            { field: "withdrawnText", visible: { field: "withdrawnText", ne: "" } },
            { field: "resumedText", visible: { field: "resumedText", ne: "" } },
            { field: "notifiedText", visible: { field: "notifiedText", ne: "" } },
            { field: "versionText", span: 2, visible: { field: "versionText", ne: "" } },
            { field: "cancelledText", visible: { field: "cancelledText", ne: "" } },
          ],
        },
      ],
    },
    fieldLabels: Object.fromEntries(
      [
        "subject",
        "notifiedText",
        "withdrawnText",
        "resumedText",
        "nextStepText",
        "stoppedResultText",
        "versionText",
        "rejectionNote",
        "rejectedText",
        "approveBlockedText",
        "secondAdminNote",
        "approveConfirm",
        "previewText",
        "whenText",
        "reachText",
        "countText",
        "tenantsText",
        "excludedText",
        "writtenText",
        "submittedText",
        "approvedText",
        "stoppedText",
        "cancelledText",
        "stopReason",
        "resultText",
      ].map((name) => [name, field(name)]),
    ),
    primaryAction: "submit",
    inlineActions: ["edit", "probe", "copyStopped", "recipients", "print"],
    footerActions: ["approve", "reject", "stop", "resume", "cancel"],
    actions: [
      {
        kind: "drawer",
        id: "edit",
        label: i18nKey("broadcasts.action.edit"),
        screen: BroadcastScreens.editForm,
        params: idAndVersion,
        visible: { field: "isEditable", eq: true },
      },
      {
        kind: "writeHandler",
        id: "probe",
        label: i18nKey("broadcasts.action.probe"),
        icon: "mail",
        handler: BroadcastHandlers.probe,
        payload: { pick: ["id"] },
        visible: { field: "isEditable", eq: true },
        successMessage: i18nKey("broadcasts.action.probe.done"),
      },
      {
        kind: "writeHandler",
        id: "submit",
        label: i18nKey("broadcasts.action.submit"),
        icon: "send",
        handler: BroadcastHandlers.submit,
        payload: idAndVersion,
        visible: { field: "isDraft", eq: true },
        disabled: { field: "needsSecondAdmin", eq: true },
        disabledReason: i18nKey("broadcasts.submit.needsSecondAdmin"),
        style: "primary",
        successMessage: i18nKey("broadcasts.action.submit.done"),
      },
      {
        kind: "writeHandler",
        id: "approve",
        label: i18nKey("broadcasts.action.approve"),
        handler: BroadcastHandlers.approve,
        payload: { map: { id: "id", version: "version", expectedCount: "countNow" } },
        confirm: { key: "broadcasts.approve.confirmBox", params: { sentence: "approveConfirm" } },
        visible: { field: "isInReview", eq: true },
        disabled: { field: "canApprove", eq: false },
        disabledReason: i18nKey("broadcasts.approve.blocked"),
        style: "primary",
        successMessage: i18nKey("broadcasts.action.approve.done"),
      },
      {
        kind: "drawer",
        id: "reject",
        label: i18nKey("broadcasts.action.reject"),
        screen: BroadcastScreens.rejectForm,
        params: idAndVersion,
        visible: { field: "canApprove", eq: true },
      },
      {
        kind: "writeHandler",
        id: "recall",
        label: i18nKey("broadcasts.action.recall"),
        icon: "undo",
        handler: BroadcastHandlers.recall,
        payload: idAndVersion,
        visible: { field: "isEditable", eq: true },
        disabled: { field: "isDraft", eq: true },
      },
      {
        kind: "drawer",
        id: "stop",
        label: i18nKey("broadcasts.action.stop"),
        icon: "circle-stop",
        screen: BroadcastScreens.stopForm,
        params: { pick: ["id"] },
        visible: { field: "isRunning", eq: true },
        style: "danger",
      },
      {
        kind: "writeHandler",
        id: "resume",
        label: i18nKey("broadcasts.action.resume"),
        icon: "play",
        handler: BroadcastHandlers.resume,
        payload: idAndVersion,
        confirm: "broadcasts.resume.confirm",
        style: "primary",
        visible: { field: "isStopped", eq: true },
      },
      {
        kind: "writeHandler",
        id: "cancel",
        label: i18nKey("broadcasts.action.cancel"),
        handler: BroadcastHandlers.cancel,
        payload: idAndVersion,
        confirm: "broadcasts.cancel.confirm",
        style: "danger",
        align: "start",
        visible: { field: "isStopped", eq: true },
      },
      {
        kind: "writeHandler",
        id: "copy",
        label: i18nKey("broadcasts.action.copy"),
        handler: BroadcastHandlers.copy,
        payload: { pick: ["id"] },
        visible: { field: "isStopped", eq: false },
        successMessage: i18nKey("broadcasts.action.copy.done"),
      },
      // A stopped text cannot change any more; the corrected one starts as a copy, in plain sight.
      {
        kind: "writeHandler",
        id: "copyStopped",
        label: i18nKey("broadcasts.action.copyStopped"),
        icon: "copy",
        handler: BroadcastHandlers.copy,
        payload: { pick: ["id"] },
        style: "secondary",
        visible: { field: "isStopped", eq: true },
        successMessage: i18nKey("broadcasts.action.copy.done"),
      },
      {
        kind: "writeHandler",
        id: "remove",
        label: i18nKey("broadcasts.action.remove"),
        icon: "trash",
        handler: BroadcastHandlers.remove,
        payload: { pick: ["id"] },
        confirm: "broadcasts.remove.confirm",
        style: "danger",
        visible: { field: "isDraft", eq: true },
      },
      {
        kind: "navigate",
        id: "recipients",
        label: i18nKey("broadcasts.action.recipients"),
        icon: "users",
        screen: BroadcastScreens.recipients,
        filter: { field: "id", valueField: "id", labelField: "subject" },
      },
      {
        kind: "clientAction",
        id: "print",
        label: i18nKey("broadcasts.action.print"),
        icon: "printer",
        action: PROOF_PRINT_ACTION,
        style: "secondary",
        visible: { field: "hasResults", eq: true },
      },
    ],
    access: operator,
    dormant: true,
  };
}

function recipientsScreen(): ProjectionListScreenDefinition {
  return {
    id: BroadcastScreens.recipients,
    type: "projectionList",
    query: BroadcastQueries.recipients,
    columns: [
      { field: "name", label: i18nKey("broadcasts.recipients.col.name"), cardTitle: true },
      {
        field: "tenantName",
        label: i18nKey("broadcasts.recipients.col.tenant"),
        hideOnNarrow: true,
      },
      {
        field: "resultText",
        label: i18nKey("broadcasts.recipients.col.result"),
        narrowInline: true,
      },
    ],
    // Set by the "Who gets it" action of the detail; the query needs the message id.
    facets: [{ type: "param", field: "id", label: i18nKey("broadcasts.recipients.col.message") }],
    pageSize: RECIPIENT_PAGE_SIZE,
    emptyState: { title: i18nKey("broadcasts.recipients.empty") },
    access: operator,
    dormant: true,
  };
}

export function registerBroadcastScreens(r: FeatureRegistrar<typeof BROADCASTS_FEATURE>): void {
  r.screen(listScreen());
  r.screen(contentForm(BroadcastScreens.form, BroadcastHandlers.create, {}));
  r.screen(
    contentForm(BroadcastScreens.editForm, BroadcastHandlers.change, {
      load: { query: BroadcastQueries.detail, idParam: "id", passPrefill: true },
    }),
  );
  r.screen(detailScreen());
  r.screen(recipientsScreen());
  r.screen(reasonForm(BroadcastScreens.rejectForm, BroadcastHandlers.reject, "note"));
  r.screen(reasonForm(BroadcastScreens.stopForm, BroadcastHandlers.stop, "reason"));
  r.nav({
    id: "broadcasts",
    label: "broadcasts:nav.broadcasts",
    icon: "send",
    screen: broadcastScreenQn(BroadcastScreens.list),
    order: 45,
  });
}
