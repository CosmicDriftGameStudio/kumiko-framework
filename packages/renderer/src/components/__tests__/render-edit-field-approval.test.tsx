// Fields whose change another person must approve: locked in the form, requested in a drawer, and
// the open requests shown at their field.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  FeatureSchema,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, screen, within } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { stubDispatcher } from "../../__tests__/stub-dispatcher.ts";
import { AppFeaturesProvider } from "../../app/app-features-context.tsx";
import { type ActionNotice, ActionNoticeProvider } from "../../app/client-actions.tsx";
import {
  type ExtensionSubmitContext,
  useExtensionFormSubmit,
} from "../../app/extension-form-submit.tsx";
import { ExtensionSectionsProvider } from "../../app/extension-sections.tsx";
import type { BatchResult, Command, WriteResult } from "../../headless/index.ts";
import { mapServerError } from "../../live/error-mapping.ts";
import {
  type EditSetup,
  formError,
  input,
  itemScreen,
  saveButton,
  settle,
  showEdit,
  textField,
} from "./_render-edit-stage.tsx";

const OLD_IBAN = "DE02120300000000202051";
const NEW_IBAN = "DE89370400440532013000";
const OLD_BIC = "BYLADEM1001";
const UPDATE = "items:write:contact:update";
const CREATE = "items:write:contact:create";
const REQUEST_CHANGE = "field-approval:write:request-change";
const REJECT_CHANGE = "field-approval:write:reject-change";
const PENDING_CHANGES = "field-approval:query:pending-changes";
const DRAWER = "render-edit-field-approval-drawer";
const DISCARD_DIALOG = "render-edit-field-approval-discard-dialog";
const AFTER_CREATE = "Request a value once the record is saved";
const AWAITING = "Awaiting approval";
const REQUESTED_IBAN = `Requested: ${NEW_IBAN} · awaiting approval`;
const REQUESTED_BY_OTHERS = "A change request for this field is awaiting approval";

const contact: EntityDefinition = {
  name: "contact",
  fields: {
    name: textField,
    iban: { ...textField, required: true },
    bic: textField,
    accessPin: { ...textField, writeOnly: true },
    manager: { type: "reference", entity: "user", labelField: "name" },
    notes: { type: "longText", allowPlaintext: "test fixture" },
  },
};

type Section = EntityEditScreenDefinition["layout"]["sections"][number];
type Fields = Extract<Section, { fields: unknown }>["fields"];

/** The contact form with these fields, followed by further sections. */
const contactScreen = (fields: Fields, ...sections: Section[]) =>
  itemScreen([{ title: "Main", fields }, ...sections], { entity: "contact" });

type OpenRequest = {
  readonly id: string;
  readonly version: number;
  readonly fieldName: string;
  readonly value?: unknown;
  readonly filedByCaller?: boolean;
};

const request = (fieldName: string, rest: Partial<OpenRequest> = {}): OpenRequest => ({
  id: `fcr-${fieldName}`,
  version: 1,
  fieldName,
  ...rest,
});
const ownRequest = request("iban", { version: 3, value: NEW_IBAN, filedByCaller: true });

type ContactSetup = EditSetup & {
  readonly gated?: readonly string[];
  readonly requests?: readonly OpenRequest[];
  /** Holds the answer about gated fields and open requests back. */
  readonly pendingAnswered?: Promise<void>;
  readonly write?: (type: string) => WriteResult<unknown> | Promise<WriteResult<unknown>>;
  readonly batch?: () => BatchResult;
  readonly installed?: boolean;
};

const fieldApproval: FeatureSchema = { featureName: "field-approval", entities: {}, screens: [] };

/** Mounts the form of the saved contact `c1`, or of a new one with `entityId: ""`. */
async function showContact(setup: ContactSetup = {}) {
  const { gated = [], requests = [], pendingAnswered, write, batch, installed, ...props } = setup;
  const batches: (readonly Command[])[] = [];
  const pendingQueries: unknown[] = [];
  const notices: ActionNotice[] = [];
  const { dispatcher, writes } = stubDispatcher({
    query: async (type, payload) => {
      if (type !== PENDING_CHANGES) return { isSuccess: true, data: {} };
      pendingQueries.push(payload);
      await pendingAnswered;
      return { isSuccess: true, data: { rows: requests, gatedFields: gated } };
    },
    write: (type) => write?.(type) ?? { isSuccess: true, data: { id: "c1" } },
    batch: (commands) => {
      batches.push(commands);
      return batch?.() ?? { isSuccess: true, results: [] };
    },
  });
  const isNew = props.entityId === "";
  showEdit({
    screen: contactScreen(["name", "iban", "bic"]),
    entity: contact,
    entityId: "c1",
    writeCommand: isNew ? CREATE : UPDATE,
    payloadMode: "changes",
    initial: isNew
      ? { name: "", iban: "", bic: "" }
      : { name: "Owner", iban: OLD_IBAN, bic: OLD_BIC },
    dispatcher,
    frame: (form) => (
      <AppFeaturesProvider features={installed === false ? [] : [fieldApproval]}>
        <ActionNoticeProvider notify={(notice) => notices.push(notice)}>
          <ExtensionSectionsProvider value={{ CustomFields }}>{form}</ExtensionSectionsProvider>
        </ActionNoticeProvider>
      </AppFeaturesProvider>
    ),
    ...props,
  });
  await settle();
  return {
    batches,
    pendingQueries,
    notices,
    written: (type: string) => writes.filter((one) => one.type === type).map((one) => one.payload),
  };
}

const click = (target: HTMLElement) => settle(() => fireEvent.click(target));
const type = (target: HTMLElement, value: string) =>
  fireEvent.change(target, { target: { value } });
const requestButton = (field: string) => screen.queryByTestId(`field-approval-request-${field}`);
const withdrawButton = (field: string) =>
  screen.queryByTestId<HTMLButtonElement>(`field-approval-withdraw-${field}`);
const isInField = (field: string, text: string) =>
  screen.getByTestId(`field-kumiko-edit-${field}`).contains(screen.getByText(text));

/** Opens the request drawer of a field; its form is nested in the form of the record. */
async function openDrawer(field = "iban") {
  await click(screen.getByTestId(`field-approval-request-${field}`));
  const drawer = screen.getByTestId(DRAWER);
  const submit = within(drawer).getByTestId<HTMLButtonElement>("render-edit-submit");
  return {
    drawer,
    submit,
    drawerInput: (name: string) => within(drawer).getByLabelText<HTMLInputElement>(name),
    ibanIssue: () => within(drawer).queryByTestId(/^field-kumiko-edit-.+-iban-issue$/),
    requestIban: async (value: string) => {
      type(within(drawer).getByLabelText("iban"), value);
      await click(submit);
    },
  };
}

test("a save the server refuses shows the approval error once, at the field", async () => {
  // Mapped like the live dispatcher maps the 403 for a gated field.
  const error = mapServerError({
    code: "access_denied",
    httpStatus: 403,
    i18nKey: "errors.access.fieldApprovalRequired",
    message: "field approval required",
    details: { reason: "field_approval_required", entity: "contact", fields: ["iban"] },
  });
  await showContact({ write: () => ({ isSuccess: false, error }) });
  type(input("name"), "Owner GmbH");
  type(input("iban"), NEW_IBAN);
  await click(saveButton());

  const issue = screen.getByTestId("field-kumiko-edit-iban-issue");
  expect(issue.textContent).toBe("errors.access.fieldApprovalRequired");
  expect(formError()).toBeNull();
  expect(input("name").value).toBe("Owner GmbH");
  expect(input("iban").value).toBe(NEW_IBAN);
  expect(screen.queryByText("Needs approval")).toBeNull();
  expect(screen.queryByTestId("render-edit-field-approval-submit")).toBeNull();
});

const lockedText = (field: string) => screen.queryByTestId(`field-value-${field}`)?.textContent;

describe("a gated field in the form", () => {
  test("is read-only and stays out of the save", async () => {
    const { written } = await showContact({ gated: ["iban", "bic"] });
    expect(requestButton("iban")).not.toBeNull();
    expect(lockedText("iban")).toBe(OLD_IBAN);
    expect(input("name").disabled).toBe(false);
    type(input("name"), "Owner GmbH");
    await click(saveButton());
    expect(written(UPDATE)).toHaveLength(1);
    const saved = JSON.stringify(written(UPDATE));
    expect(saved).toContain("Owner GmbH");
    expect(saved).not.toContain("iban");
  });

  test("is an ordinary field for an approver", async () => {
    const { written } = await showContact();
    expect(input("iban").disabled).toBe(false);
    expect(requestButton("iban")).toBeNull();
    type(input("iban"), NEW_IBAN);
    await click(saveButton());
    expect(written(UPDATE)).toHaveLength(1);
    expect(JSON.stringify(written(UPDATE))).toContain(NEW_IBAN);
  });

  test("without the feature nothing is asked and nothing locked", async () => {
    const setup = { installed: false, gated: ["iban"], requests: [request("iban")] };
    const { pendingQueries } = await showContact(setup);
    expect(pendingQueries).toStrictEqual([]);
    expect(input("iban").disabled).toBe(false);
    expect(requestButton("iban")).toBeNull();
    expect(screen.queryByText(AWAITING)).toBeNull();
  });

  test("of a new record is read-only with a hint and without an action", async () => {
    const { pendingQueries } = await showContact({ gated: ["iban"], entityId: "" });
    expect(isInField("iban", AFTER_CREATE)).toBe(true);
    expect(lockedText("iban")).toBeDefined();
    expect(requestButton("iban")).toBeNull();
    expect(pendingQueries).toEqual([{ entityType: "contact", entityId: null }]);
  });

  test("of a new record stays out of the payload, even with a start value", async () => {
    const { written } = await showContact({
      gated: ["iban"],
      entityId: "",
      payloadMode: "values",
      initial: { name: "", iban: OLD_IBAN, bic: "" },
    });
    type(input("name"), "Owner GmbH");
    await click(saveButton());
    expect(written(CREATE)).toEqual([{ name: "Owner GmbH" }]);
  });

  test("typed into before the answer arrives stays editable until it is reverted", async () => {
    let answer = () => {};
    const pendingAnswered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await showContact({ gated: ["iban", "bic"], pendingAnswered });
    type(input("iban"), NEW_IBAN);
    await settle(answer);
    expect(lockedText("bic")).toBe(OLD_BIC);
    expect(input("iban").disabled).toBe(false);
    type(input("iban"), OLD_IBAN);
    expect(lockedText("iban")).toBe(OLD_IBAN);
  });

  test("that the layout makes read-only offers no request", async () => {
    const lockedIban = { field: "iban", readOnly: { field: "name", eq: "Owner" } };
    const locked = contactScreen(["name", lockedIban, "bic"]);
    await showContact({ gated: ["iban", "bic"], screen: locked });
    expect(requestButton("bic")).not.toBeNull();
    expect(requestButton("iban")).toBeNull();
  });
});

let extensionSubmits: ExtensionSubmitContext[] = [];

function CustomFields(): ReactNode {
  const [dirty, setDirty] = useState(false);
  useExtensionFormSubmit({
    dirty,
    onSubmit: async (context) => {
      extensionSubmits.push(context);
      return { isSuccess: true as const };
    },
  });
  return <button type="button" data-testid="touch-extension" onClick={() => setDirty(true)} />;
}

// The payload builder is the one of the entity edit screen: no change, no update.
test.each<[string, string | undefined, EditSetup, number]>([
  ["with a changed field", "Owner GmbH", {}, 1],
  [
    "alone, without an empty update",
    undefined,
    { buildPayload: ({ changes }) => ({ id: "c1", version: 1, changes }) },
    0,
  ],
])("next to a gated field Save also saves an extension %s", async (_name, name, props, updates) => {
  extensionSubmits = [];
  const { written } = await showContact({
    gated: ["iban"],
    screen: contactScreen(["name", "iban", "bic"], {
      kind: "extension",
      title: "Custom Fields",
      component: { react: { __component: "CustomFields" } },
      contributesToFormSubmit: true,
    }),
    ...props,
  });
  await click(screen.getByTestId("touch-extension"));
  if (name !== undefined) type(input("name"), name);
  await click(saveButton());
  expect(extensionSubmits).toEqual([{ entityId: "c1", saveNow: false }]);
  expect(written(UPDATE)).toHaveLength(updates);
  expect(written(REQUEST_CHANGE)).toStrictEqual([]);
});

describe("the request drawer", () => {
  test("files only the changed field, in one batch and without an update", async () => {
    const { written, batches } = await showContact({ gated: ["iban", "bic"] });
    const { drawerInput, requestIban } = await openDrawer();
    expect(drawerInput("bic").value).toBe(OLD_BIC);
    await requestIban(NEW_IBAN);
    const payload = { entityType: "contact", entityId: "c1", fieldName: "iban", value: NEW_IBAN };
    expect(batches).toEqual([[{ type: REQUEST_CHANGE, payload }]]);
    expect(written(UPDATE)).toStrictEqual([]);
  });

  test("closes once filed; the field answers instead of a notice", async () => {
    const requests: OpenRequest[] = [];
    const { notices, pendingQueries } = await showContact({
      gated: ["iban"],
      requests,
      batch: () => {
        requests.push(ownRequest);
        return { isSuccess: true, results: [] };
      },
    });
    const { requestIban } = await openDrawer();
    await requestIban(NEW_IBAN);
    expect(screen.queryByTestId(DRAWER)).toBeNull();
    expect(isInField("iban", REQUESTED_IBAN)).toBe(true);
    expect(notices).toEqual([]);
    expect(pendingQueries).toHaveLength(2);
    expect(lockedText("iban")).toBe(OLD_IBAN);
  });

  test("stays open with the error at the field when the batch fails", async () => {
    const i18nKey = "errors.validation.invalidIban";
    const error = { code: "validation_failed", httpStatus: 400, i18nKey, message: "invalid" };
    const { batches } = await showContact({
      gated: ["iban", "bic"],
      batch: () => ({ isSuccess: false, failedIndex: 0, results: [], error }),
    });
    const { drawer, requestIban, ibanIssue } = await openDrawer();
    await requestIban("DE00");
    expect(batches).toHaveLength(1);
    expect(ibanIssue()?.textContent).toBe(i18nKey);
    expect(drawer.isConnected).toBe(true);
  });

  test("validates before it files", async () => {
    const { batches } = await showContact({ gated: ["iban"] });
    const { requestIban, ibanIssue } = await openDrawer();
    await requestIban("");
    expect(ibanIssue()).not.toBeNull();
    expect(batches).toEqual([]);
  });

  test("files and reports nothing while no field has changed", async () => {
    const { batches, notices } = await showContact({ gated: ["iban"] });
    const { drawer, submit } = await openDrawer();
    expect(submit.disabled).toBe(true);
    // The Enter key submits a form past its disabled button.
    await settle(() => submit.form && fireEvent.submit(submit.form));
    expect(batches).toEqual([]);
    expect(notices).toEqual([]);
    expect(screen.getByTestId(DRAWER)).toBe(drawer);
  });

  test("asks before it drops input: cancel keeps it, discard files nothing", async () => {
    const { batches } = await showContact({ gated: ["iban"] });
    const { drawerInput } = await openDrawer();
    type(drawerInput("iban"), NEW_IBAN);

    await click(screen.getByTestId(`${DRAWER}-close`));
    await click(screen.getByTestId(`${DISCARD_DIALOG}-cancel`));
    expect(screen.queryByTestId(DISCARD_DIALOG)).toBeNull();
    expect(drawerInput("iban").value).toBe(NEW_IBAN);

    await click(screen.getByTestId(`${DRAWER}-close`));
    await click(screen.getByTestId(`${DISCARD_DIALOG}-confirm`));
    expect(screen.queryByTestId(DRAWER)).toBeNull();
    expect(batches).toEqual([]);
  });
});

describe("an open request", () => {
  test("shows at its field in a freshly loaded form", async () => {
    const { pendingQueries } = await showContact({ requests: [request("iban")] });
    expect(isInField("iban", AWAITING)).toBe(true);
    expect(input("iban").value).toBe(OLD_IBAN);
    expect(pendingQueries).toEqual([{ entityType: "contact", entityId: "c1" }]);
  });

  test("names the requested value while the field keeps the saved one", async () => {
    await showContact({ requests: [request("iban", { value: NEW_IBAN })] });
    expect(isInField("iban", REQUESTED_IBAN)).toBe(true);
    expect(input("iban").value).toBe(OLD_IBAN);
    expect(screen.queryByText(AWAITING)).toBeNull();
  });

  const MANAGER_ID = "7f3c2a10-0000-4000-8000-000000000001";

  test.each([
    ["a writeOnly field shows no value", "accessPin", true, AWAITING],
    ["a reference shows no raw id", "manager", MANAGER_ID, AWAITING],
    [
      "a document shows its plain text",
      "notes",
      "<p>New <strong>text</strong></p>",
      "Requested: New text · awaiting approval",
    ],
  ])("%s", async (_name, field, value, hint) => {
    const fields = [
      "name",
      "accessPin",
      "manager",
      { field: "notes", editor: "document" as const },
    ];
    await showContact({ requests: [request(field, { value })], screen: contactScreen(fields) });
    expect(isInField(field, hint)).toBe(true);
    expect(screen.queryAllByText(/Requested:/)).toHaveLength(hint === AWAITING ? 0 : 1);
    expect(screen.queryByText(new RegExp(MANAGER_ID))).toBeNull();
  });

  test("of someone else blocks a second one and shows no value", async () => {
    const requests = [request("bic", { filedByCaller: false })];
    await showContact({ gated: ["iban", "bic"], requests });
    expect(isInField("bic", REQUESTED_BY_OTHERS)).toBe(true);
    expect(requestButton("bic")).toBeNull();
    expect(withdrawButton("bic")).toBeNull();
    const { drawer, drawerInput } = await openDrawer("iban");
    expect(within(drawer).queryByLabelText("bic")).toBeNull();
    expect(drawerInput("iban").value).toBe(OLD_IBAN);
  });

  test("of someone else shows its value to an approver", async () => {
    await showContact({ requests: [{ ...ownRequest, filedByCaller: false }] });
    expect(isInField("iban", REQUESTED_IBAN)).toBe(true);
    expect(screen.queryByText(REQUESTED_BY_OTHERS)).toBeNull();
  });
});

describe("withdrawing a request", () => {
  const withdrawIban = async () => {
    const button = withdrawButton("iban");
    if (button === null) throw new Error("the request offers no withdraw");
    await click(button);
    return button;
  };

  test("is offered to the requester only, rejects the request and asks again", async () => {
    const { written, pendingQueries } = await showContact({
      gated: ["iban", "bic"],
      requests: [ownRequest, request("bic", { filedByCaller: false })],
    });
    expect(withdrawButton("bic")).toBeNull();
    expect(requestButton("iban")).toBeNull();
    await withdrawIban();
    expect(written(REJECT_CHANGE)).toEqual([{ id: "fcr-iban", version: 3 }]);
    expect(pendingQueries).toHaveLength(2);
  });

  test("a double click sends one call", async () => {
    let answer = () => {};
    const write = () =>
      new Promise<WriteResult<unknown>>((resolve) => {
        answer = () => resolve({ isSuccess: true, data: { id: "fcr-iban" } });
      });
    const { written } = await showContact({ gated: ["iban"], requests: [ownRequest], write });
    const button = withdrawButton("iban");
    // Each click renders before the next one, as in the browser.
    for (const target of [button, button]) if (target) fireEvent.click(target);
    expect(written(REJECT_CHANGE)).toHaveLength(1);
    expect(button?.disabled).toBe(true);
    await settle(answer);
    expect(written(REJECT_CHANGE)).toHaveLength(1);
  });

  test("a failure shows the error and keeps the hint and the action", async () => {
    const error = mapServerError({
      code: "unprocessable",
      httpStatus: 422,
      i18nKey: "errors.unprocessable",
      message: "request not pending",
      details: { reason: "field_change_request_not_pending" },
    });
    const write = () => ({ isSuccess: false, error }) as const;
    await showContact({ gated: ["iban"], requests: [ownRequest], write });
    await withdrawIban();
    expect(formError()).not.toBeNull();
    expect(isInField("iban", REQUESTED_IBAN)).toBe(true);
    expect(withdrawButton("iban")?.disabled).toBe(false);
  });
});
