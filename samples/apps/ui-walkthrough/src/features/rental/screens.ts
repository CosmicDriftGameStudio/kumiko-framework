import {
  createDateField,
  createEmbeddedListField,
  createFilesField,
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  ActionFormScreenDefinition,
  DashboardScreenDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { RECEIPT_ACCEPT } from "./entities";
import { PAYMENT_METHODS, POSITION_KINDS, POSITION_MEASURES } from "./lease-support";
import { RENTAL_QUERIES, RENTAL_WRITES } from "./qualified-names";

const OPEN_ACCESS = {
  openToAll: {
    reason: "demo app: any signed-in user manages every lease; there is no per-user ownership",
  },
} as const;

const RENT_ADJUST_REASONS = ["indexmiete", "staffelmiete", "vereinbarung"] as const;

const OPEN_FILL_COLUMNS = [
  "mieter",
  "einheit",
  "liegenschaft",
  "beginn",
  { field: "ende", hideOnNarrow: true },
  "status",
] as const;

const openLeaseDetail = {
  kind: "navigate",
  id: "view",
  label: "rental.action.open",
  screen: "lease-detail",
  entityId: "id",
  rowClick: true,
} as const;

export const leaseListScreen: EntityListScreenDefinition = {
  id: "lease-list",
  type: "entityList",
  entity: "lease",
  pageHelp: { sections: [{ kind: "status", field: "status" }] },
  columns: [...OPEN_FILL_COLUMNS],
  defaultSort: { field: "beginn", dir: "desc" },
  pageSize: 25,
  createLabel: "rental.action.createLease",
  searchPlaceholder: "rental.search.placeholder",
  toolbarActions: [
    {
      kind: "navigate",
      id: "show-terminated",
      label: "rental.action.showTerminated",
      style: "primary",
      screen: "lease-list-short",
    },
  ],
  rowActions: [openLeaseDetail],
  access: OPEN_ACCESS,
};

// Server-grouped by status: the terminated group starts closed and shows only its count.
export const leaseListGroupedScreen: EntityListScreenDefinition = {
  id: "lease-list-grouped",
  type: "entityList",
  entity: "lease",
  columns: [...OPEN_FILL_COLUMNS],
  defaultSort: { field: "beginn", dir: "desc" },
  table: { grouping: { field: "status", collapsedWhen: "terminated" } },
  pageSize: 25,
  dormant: true,
  rowActions: [openLeaseDetail],
  access: OPEN_ACCESS,
};

export const leaseListShortScreen: EntityListScreenDefinition = {
  id: "lease-list-short",
  type: "entityList",
  entity: "lease",
  columns: [...OPEN_FILL_COLUMNS],
  defaultSort: { field: "beginn", dir: "desc" },
  filter: { field: "status", op: "eq", value: "terminated" },
  pageSize: 25,
  dormant: true,
  rowActions: [openLeaseDetail],
  access: OPEN_ACCESS,
};

export const leaseEditScreen: EntityEditScreenDefinition = {
  id: "lease-edit",
  type: "entityEdit",
  entity: "lease",
  dormant: true,
  listScreenId: "lease-list",
  layout: {
    sections: [
      {
        columns: 2,
        fields: [
          "mieter",
          "einheit",
          "liegenschaft",
          "beginn",
          "ende",
          "status",
          "grundmiete",
          "kuendigungsfrist",
          "zahltag",
        ],
      },
    ],
  },
  access: OPEN_ACCESS,
};

export const positionEditScreen: EntityEditScreenDefinition = {
  id: "position-edit",
  type: "entityEdit",
  entity: "leasePosition",
  dormant: true,
  listScreenId: "lease-list",
  redirect: { screen: "lease-detail", idFrom: "lease" },
  layout: {
    sections: [
      {
        columns: 2,
        fields: [
          { field: "lease", visible: false },
          "art",
          "einheit",
          "betrag",
          "gueltigVon",
          "gueltigBis",
        ],
      },
    ],
  },
  access: OPEN_ACCESS,
};

export const partyEditScreen: EntityEditScreenDefinition = {
  id: "party-edit",
  type: "entityEdit",
  entity: "leaseParty",
  dormant: true,
  listScreenId: "lease-list",
  redirect: { screen: "lease-detail", idFrom: "lease" },
  layout: {
    sections: [
      {
        columns: 2,
        fields: [{ field: "lease", visible: false }, "name", "rolle"],
      },
    ],
  },
  access: OPEN_ACCESS,
};

const POSITION_COLUMNS = [
  { field: "art", label: "rental:entity:leasePosition:field:art" },
  { field: "einheit", label: "rental:entity:leasePosition:field:einheit" },
  { field: "betrag", label: "rental:entity:leasePosition:field:betrag", valueType: "money" },
  {
    field: "gueltigVon",
    label: "rental:entity:leasePosition:field:gueltigVon",
    sortable: true,
  },
  {
    field: "gueltigBis",
    label: "rental:entity:leasePosition:field:gueltigBis",
    hideOnNarrow: true,
  },
] as const;

export const leaseDetailScreen: ProjectionDetailScreenDefinition = {
  id: "lease-detail",
  type: "projectionDetail",
  dormant: true,
  listScreenId: "lease-list",
  query: RENTAL_QUERIES.leaseAkte,
  header: {
    title: "mieter",
    subtitle: [
      { field: "einheit", navigate: { screen: "lease-hub", entityId: "id" } },
      { field: "liegenschaft", navigate: { screen: "lease-list" } },
    ],
    status: "statusLabel",
    statusToneField: "status",
    statusTones: { active: "ok", terminated: "bad" },
  },
  metrics: [
    { field: "grundmiete", label: "rental:entity:lease:field:grundmiete" },
    { field: "beginn", label: "rental:entity:lease:field:beginn" },
    { field: "kuendigungsfrist", label: "rental:entity:lease:field:kuendigungsfrist" },
    { field: "zahltag", label: "rental:entity:lease:field:zahltag" },
    { field: "mieter", label: "rental:entity:lease:field:mieter" },
  ],
  fieldLabels: {
    grundmiete: "rental:entity:lease:field:grundmiete",
    beginn: "rental:entity:lease:field:beginn",
    kuendigungsfrist: "rental:entity:lease:field:kuendigungsfrist",
    zahltag: "rental:entity:lease:field:zahltag",
    mieter: "rental:entity:lease:field:mieter",
    einheit: "rental:entity:lease:field:einheit",
    liegenschaft: "rental:entity:lease:field:liegenschaft",
    ende: "rental:entity:lease:field:ende",
    vorgaenger: "rental:entity:lease:field:vorgaenger",
    kontostand: "rental:entity:lease:field:kontostand",
    notizen: "rental:entity:lease:field:notizen",
  },
  layout: {
    mode: "tabs",
    sections: [
      {
        id: "parties",
        kind: "relatedList",
        title: "rental.tab.parties",
        query: RENTAL_QUERIES.partyList,
        parentFilter: { field: "lease" },
        countField: "partyCount",
        searchable: true,
        facets: [
          {
            field: "rolle",
            type: "select",
            label: "rental:entity:leaseParty:field:rolle",
            options: [
              { value: "Hauptmieter", label: "rental.party.role.main" },
              { value: "Mitmieterin", label: "rental.party.role.co" },
            ],
          },
        ],
        columns: [
          { field: "name", label: "rental:entity:leaseParty:field:name" },
          { field: "rolle", label: "rental:entity:leaseParty:field:rolle" },
        ],
        toolbarActions: [
          {
            kind: "navigate",
            id: "add-party",
            label: "rental.action.addParty",
            screen: "party-edit",
            params: { map: { lease: "id" } },
          },
        ],
      },
      {
        id: "positions",
        kind: "relatedList",
        title: "rental.tab.positions",
        query: RENTAL_QUERIES.positionList,
        countField: "positionCount",
        description: "rental.positions.description",
        itemNoun: "rental.positions.noun",
        columns: [...POSITION_COLUMNS],
        defaultSort: { field: "gueltigVon", dir: "desc" },
        toolbarActions: [
          {
            kind: "navigate",
            id: "add-position",
            label: "rental.action.addPosition",
            screen: "position-edit",
            params: { map: { lease: "id" } },
          },
        ],
        rowActions: [
          {
            kind: "drawer",
            id: "adjust-rent",
            icon: "pencil",
            label: "rental.action.adjustRent",
            screen: "adjust-rent",
            params: {
              map: {
                positionId: "id",
                art: "art",
                einheit: "einheit",
                einzelpreis: "betragWert",
                neuerBetrag: "betragWert",
                betrag: "betragWert",
                gueltigVon: "gueltigVonIso",
              },
            },
          },
        ],
      },
      {
        id: "account",
        kind: "fields",
        title: "rental.tab.account",
        fields: ["kontostand"],
      },
      {
        id: "contract-data",
        kind: "fields",
        title: "rental.tab.contractData",
        columns: 2,
        fields: [
          "einheit",
          "liegenschaft",
          "beginn",
          "ende",
          { field: "vorgaenger", refEntity: "lease", refLabelField: "einheit" },
        ],
      },
      {
        id: "notes",
        kind: "fields",
        title: "rental.tab.notes",
        fields: ["notizen"],
      },
      {
        id: "note-history",
        kind: "extension",
        title: "rental.tab.noteHistory",
        component: { react: { __component: "NotesSection" } },
        entityName: "lease",
      },
    ],
  },
  actions: [
    {
      kind: "writeHandler",
      id: "terminate",
      icon: "calendar",
      label: "rental.action.terminate",
      handler: RENTAL_WRITES.leaseTerminate,
      payload: { pick: ["id"] },
      confirm: "rental.action.terminateConfirm",
      visible: { field: "status", eq: "active" },
    },
    {
      kind: "navigate",
      id: "edit-lease",
      label: "rental.action.editLease",
      screen: "lease-edit",
      entityId: "id",
    },
  ],
  access: OPEN_ACCESS,
};

// Same record as lease-detail, but with a client component in the header slot
// and an extension tab, so the shell-header placement and the unframed
// extension tab are visible. Dormant: opened by URL (/lease-hub/<id>).
export const leaseHubScreen: ProjectionDetailScreenDefinition = {
  ...leaseDetailScreen,
  id: "lease-hub",
  slots: { header: { react: { __component: "LeaseHubHeader" } } },
  actions: [
    {
      kind: "navigate",
      id: "edit-lease",
      label: "rental.action.editLease",
      screen: "lease-edit",
      entityId: "id",
    },
  ],
  layout: {
    mode: "tabs",
    sections: [
      ...leaseDetailScreen.layout.sections.slice(0, 4),
      {
        id: "history",
        kind: "extension",
        title: "rental.tab.history",
        component: { react: { __component: "LeaseHubHistory" } },
        entityName: "lease",
      },
      ...leaseDetailScreen.layout.sections.slice(4),
    ],
  },
};

export const rentalDashboardScreen: DashboardScreenDefinition = {
  id: "rental-dashboard",
  type: "dashboard",
  panels: [
    {
      kind: "stat",
      id: "debt",
      label: "rental.dashboard.debt",
      query: RENTAL_QUERIES.kennzahlen,
      valueField: "debt",
      subField: "debtSub",
      deltaField: "debtDelta",
      deltaDirectionField: "debtDeltaDirection",
    },
    {
      kind: "stat",
      id: "rent",
      label: "rental.dashboard.rent",
      query: RENTAL_QUERIES.kennzahlen,
      valueField: "rent",
      subField: "rentSub",
    },
    {
      kind: "text",
      id: "profile-hint",
      label: "rental.dashboard.profileHint.title",
      blocks: [
        { kind: "paragraph", text: "rental.dashboard.profileHint.text" },
        {
          kind: "link",
          text: "rental.dashboard.profileHint.link",
          screen: "management-profile",
          roles: ["Admin"],
        },
      ],
    },
  ],
  access: OPEN_ACCESS,
};

export const managementProfileScreen: ActionFormScreenDefinition = {
  id: "management-profile",
  type: "actionForm",
  handler: RENTAL_WRITES.managementProfileSave,
  load: { query: RENTAL_QUERIES.managementProfile, singleton: true },
  fields: {
    name: createTextField({ personal: false, reason: "is_business_data", required: true }),
    anschrift: createTextField({ personal: false, reason: "is_business_data" }),
    zahlungsziel: createNumberField({ integer: true, required: true }),
  },
  fieldLabels: {
    name: "rental:entity:__action-form__:field:profileName",
    anschrift: "rental:entity:__action-form__:field:anschrift",
    zahlungsziel: "rental:entity:__action-form__:field:zahlungsziel",
  },
  layout: {
    sections: [
      {
        description: "rental.managementProfile.hint",
        fields: ["name", "anschrift", "zahlungsziel"],
      },
    ],
  },
  access: OPEN_ACCESS,
};

export const adjustRentScreen: ActionFormScreenDefinition = {
  id: "adjust-rent",
  type: "actionForm",
  dormant: true,
  handler: RENTAL_WRITES.rentAdjust,
  fields: {
    positionId: createTextField({ personal: false, reason: "is_business_data", required: true }),
    wirksamAb: createDateField({ required: true }),
    art: createTextField({ personal: false, reason: "is_business_data" }),
    einheit: createTextField({ personal: false, reason: "is_business_data" }),
    betrag: { type: "money", currency: { kind: "literal", code: "EUR" } },
    gueltigVon: createDateField(),
    einzelpreis: { type: "money", required: true, currency: { kind: "literal", code: "EUR" } },
    neuerBetrag: { type: "money", required: true, currency: { kind: "literal", code: "EUR" } },
    begruendung: createSelectField({
      options: RENT_ADJUST_REASONS,
      display: "dropdown",
      default: "indexmiete",
      required: true,
    }),
  },
  fieldLabels: {
    positionId: "rental:entity:__action-form__:field:positionId",
    wirksamAb: "rental:entity:__action-form__:field:wirksamAb",
    art: "rental:entity:__action-form__:field:art",
    einheit: "rental:entity:__action-form__:field:einheit",
    betrag: "rental:entity:__action-form__:field:betrag",
    gueltigVon: "rental:entity:__action-form__:field:gueltigVon",
    einzelpreis: "rental:entity:__action-form__:field:einzelpreis",
    neuerBetrag: "rental:entity:__action-form__:field:neuerBetrag",
    begruendung: "rental:entity:__action-form__:field:begruendung",
  },
  layout: {
    sections: [
      {
        description: "rental.adjustRent.hint",
        fields: [
          { field: "positionId", visible: false },
          { field: "art", visible: false },
          { field: "einheit", visible: false },
          { field: "betrag", visible: false },
          { field: "gueltigVon", visible: false },
          "wirksamAb",
          "einzelpreis",
          "neuerBetrag",
          "begruendung",
        ],
      },
    ],
  },
  summary: {
    title: "rental.adjustRent.summary.title",
    subtitle: "rental.adjustRent.summary.subtitle",
  },
  access: OPEN_ACCESS,
};

export const recordPositionsScreen: ActionFormScreenDefinition = {
  id: "record-positions",
  type: "actionForm",
  dormant: true,
  listScreenId: "lease-list",
  handler: RENTAL_WRITES.positionsRecord,
  fields: {
    lease: { type: "reference", entity: "lease", required: true, labelField: "einheit" },
    items: createEmbeddedListField(
      {
        unit: { type: "reference", entity: "lease", required: true, labelField: "einheit" },
        kind: { type: "select", options: POSITION_KINDS, required: true },
        quantity: { type: "decimal", scale: 2, required: true },
        measure: { type: "select", options: POSITION_MEASURES, required: true },
        unitPrice: { type: "money", required: true },
        vatRate: { type: "decimal", scale: 2 },
        validFrom: { type: "date", required: true },
        validTo: { type: "date" },
      },
      { required: true },
    ),
    zahlungsweise: createSelectField({ options: PAYMENT_METHODS, display: "dropdown" }),
  },
  fieldLabels: {
    lease: "rental:entity:__action-form__:field:lease",
    items: "rental:entity:__action-form__:field:items",
    zahlungsweise: "rental:entity:__action-form__:field:zahlungsweise",
  },
  layout: {
    width: "full",
    sections: [
      { fields: ["lease"] },
      { title: "rental.section.items", columns: 1, fields: ["items"] },
      { fields: ["zahlungsweise"] },
    ],
  },
  submitLabel: "rental.action.recordPositions",
  access: OPEN_ACCESS,
};

const EUR = { kind: "literal", code: "EUR" } as const;

export const receiveInvoiceLines = createEmbeddedListField(
  {
    description: {
      type: "text",
      allowPlaintext: "invoice line description of the walkthrough, no personal data",
      required: true,
    },
    amount: { type: "money", required: true },
    vatRate: { type: "decimal", scale: 2, required: true },
    vatAmount: { type: "money" },
  },
  {
    minItems: 1,
    derived: { vatAmount: { op: "percent", from: ["amount", "vatRate"] } },
    totals: [
      { label: "rental.total.net", from: ["amount"] },
      { label: "rental.total.vat", from: ["vatAmount"] },
      { label: "rental.total.gross", from: ["amount", "vatAmount"] },
    ],
  },
);

export const receiveInvoiceScreen: ActionFormScreenDefinition = {
  id: "receive-invoice",
  type: "actionForm",
  handler: RENTAL_WRITES.invoiceReceive,
  fields: {
    supplier: createTextField({ personal: "tenant", find: "none", required: true }),
    invoiceNumber: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
    }),
    lines: receiveInvoiceLines,
    netTotal: { type: "money", currency: EUR },
    vatTotal: { type: "money", currency: EUR },
    grossTotal: { type: "money", currency: EUR },
  },
  derive: {
    netTotal: { op: "listSum", list: "lines", cell: "amount" },
    vatTotal: { op: "listSum", list: "lines", cell: "vatAmount" },
    grossTotal: { op: "sum", from: ["netTotal", "vatTotal"] },
  },
  layout: {
    width: "full",
    sections: [
      { fields: ["supplier", "invoiceNumber"] },
      {
        title: "rental.section.invoiceLines",
        description: "rental.section.invoiceLines.description",
        columns: 1,
        fields: ["lines"],
      },
    ],
  },
  submitLabel: "rental.action.receiveInvoice",
  access: OPEN_ACCESS,
};

// Fixtures for the UI-gap screenshots: a confirm-gated primary action that is
// visible only while the lease is active (a terminated lease falls back to edit
// as the main button), and a list that is empty because of its default filter.
export const leaseDetailGapsScreen: ProjectionDetailScreenDefinition = {
  ...leaseDetailScreen,
  id: "lease-detail-gaps",
  detailFor: "lease",
  primaryAction: "terminate",
  actions: [
    {
      kind: "writeHandler",
      id: "terminate",
      icon: "circle-stop",
      label: "rental.action.terminate",
      handler: RENTAL_WRITES.leaseTerminate,
      payload: { pick: ["id"] },
      confirm: "rental.action.terminateConfirm",
      style: "primary",
      visible: { field: "status", eq: "active" },
    },
  ],
};

export const leaseListEmptyScreen: EntityListScreenDefinition = {
  id: "lease-list-empty",
  type: "entityList",
  entity: "lease",
  dormant: true,
  description: "rental.leaseListEmpty.description",
  emptyState: {
    title: "rental.leaseListEmpty.emptyTitle",
    description: "rental.leaseListEmpty.emptyDescription",
  },
  columns: [...OPEN_FILL_COLUMNS],
  defaultSort: { field: "beginn", dir: "desc" },
  filter: { field: "status", op: "eq", value: "terminated" },
  defaultFilters: { status: ["active"] },
  createLabel: "rental.action.createLease",
  searchPlaceholder: "rental.search.placeholder",
  rowActions: [openLeaseDetail],
  access: OPEN_ACCESS,
};

// Reference column next to empty plain cells: the predecessor links to its
// lease, a lease without one shows the empty-value placeholder.
export const leaseSuccessionListScreen: EntityListScreenDefinition = {
  id: "lease-succession-list",
  type: "entityList",
  entity: "lease",
  dormant: true,
  columns: ["mieter", "vorgaenger", "ende", "beginn"],
  defaultSort: { field: "beginn", dir: "desc" },
  pageSize: 25,
  rowActions: [openLeaseDetail],
  access: OPEN_ACCESS,
};

export const leaseUnterlagenScreen: ProjectionDetailScreenDefinition = {
  id: "lease-unterlagen",
  type: "projectionDetail",
  dormant: true,
  query: RENTAL_QUERIES.leaseUnterlagen,
  recordTitleField: "titel",
  fieldLabels: { unterlagen: "rental.unterlagen.label" },
  layout: {
    sections: [
      {
        title: "rental.unterlagen.section",
        description: "rental.unterlagen.sectionDescription",
        icon: "file",
        fields: [{ field: "unterlagen", renderer: { format: "file" } }],
      },
    ],
  },
  access: OPEN_ACCESS,
};

export const uploadReceiptsScreen: ActionFormScreenDefinition = {
  id: "upload-standard-layout",
  type: "actionForm",
  description: "rental.upload.screenDescription",
  handler: RENTAL_WRITES.receiptsUpload,
  fields: {
    belege: createFilesField({
      personal: false,
      reason: "is_business_data",
      accept: RECEIPT_ACCEPT,
      maxSize: "10MB",
      maxCount: 10,
      display: "dropzone",
    }),
  },
  fieldLabels: { belege: "rental:entity:__action-form__:field:belege" },
  layout: {
    sections: [
      {
        icon: "upload",
        title: "rental.upload.zoneTitle",
        description: "rental.upload.description",
        fields: ["belege"],
      },
    ],
  },
  submitLabel: "rental.upload.submit",
  successFacts: [
    { field: "count", label: "rental.upload.factCount" },
    { field: "belege", label: "rental.upload.factFiles" },
  ],
  resetOnSuccess: true,
  cancelTarget: false,
  access: OPEN_ACCESS,
};
