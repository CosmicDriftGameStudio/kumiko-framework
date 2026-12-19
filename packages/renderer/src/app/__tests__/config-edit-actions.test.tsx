import { describe, expect, mock, test } from "bun:test";
import type { ConfigEditAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { LocaleProvider } from "../../i18n.tsx";
import { type ButtonProps, type FieldProps, PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { createMockDispatcher, type MockWriteHandler } from "../../web/__tests__/test-utils.tsx";
import { ConfigEditActionRow } from "../config-edit-action-row.tsx";

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const primitives = createStubPrimitives({
  Button: ({ children, disabled, onClick, testId, title }: ButtonProps) => (
    <button type="button" disabled={disabled} onClick={onClick} data-testid={testId} title={title}>
      {children}
    </button>
  ),
  Banner: ({ children, testId }) => <div data-testid={testId}>{children}</div>,
  Field: ({ label, description, children, testId }: FieldProps) => (
    <div data-testid={testId}>
      <span>{label}</span>
      <span>{description}</span>
      {children}
    </div>
  ),
  Input: noop,
  DataTable: noop,
  Form: passChildren,
  Section: passChildren,
  Card: passChildren,
  Grid: passChildren,
  GridCell: passChildren,
  Text: ({ children, testId }) => <span data-testid={testId}>{children}</span>,
  Heading: noop,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
});

const action: ConfigEditAction = {
  id: "send-test",
  handler: "helpdesk:write:send-test",
  label: "contact.test.label",
  description: "contact.test.description",
  buttonLabel: "contact.test.button",
  afterField: "telegramChat",
  successMessage: "contact.test.sent",
};

const TEXTS: Readonly<Record<string, string>> = {
  "contact.test.label": "Test message",
  "contact.test.button": "Send test",
  "contact.test.sent": "Test sent",
  "contact.test.sentTo": "Test sent, answer at {value}",
  "contact.errors.chat": "Chat id missing",
  "kumiko.configEdit.action.saveFirst": "Save first",
};

const resolver = {
  translate: (key: string, params?: Readonly<Record<string, unknown>>) =>
    (TEXTS[key] ?? key).replace("{value}", String(params?.["value"] ?? "")),
  locale: () => "en-US",
  timeZone: () => "UTC",
  subscribe: () => () => {},
};

function rowTree(dirty: boolean, write: MockWriteHandler, shown: ConfigEditAction = action) {
  return (
    <LocaleProvider resolver={resolver}>
      <DispatcherProvider
        dispatcher={createMockDispatcher({
          write: write,
        })}
      >
        <PrimitivesProvider value={primitives}>
          <ConfigEditActionRow action={shown} dirty={dirty} />
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
}

function renderRow(dirty: boolean, write: MockWriteHandler, shown: ConfigEditAction = action) {
  return render(rowTree(dirty, write, shown));
}

describe("ConfigEditActionRow", () => {
  test("a click calls the handler with an empty payload and shows the success message", async () => {
    const write = mock<MockWriteHandler>(async (..._args: unknown[]) => ({
      isSuccess: true,
      data: {},
    }));
    const view = renderRow(false, write);
    fireEvent.click(view.getByTestId("config-edit-action-send-test-button"));
    await waitFor(() =>
      expect(view.getByTestId("config-edit-action-send-test-outcome").textContent).toBe(
        "Test sent",
      ),
    );
    expect(write.mock.calls).toEqual([["helpdesk:write:send-test", {}]]);
  });

  test("editing the form clears the outcome, and it does not come back after saving", async () => {
    const write = mock<MockWriteHandler>(async (..._args: unknown[]) => ({
      isSuccess: true,
      data: {},
    }));
    const view = renderRow(false, write);
    fireEvent.click(view.getByTestId("config-edit-action-send-test-button"));
    await waitFor(() =>
      expect(view.queryByTestId("config-edit-action-send-test-outcome")).not.toBeNull(),
    );
    view.rerender(rowTree(true, write));
    expect(view.queryByTestId("config-edit-action-send-test-outcome")).toBeNull();
    view.rerender(rowTree(false, write));
    expect(view.queryByTestId("config-edit-action-send-test-outcome")).toBeNull();
  });

  test("a value in the handler's result picks the longer message and fills it in", async () => {
    const withValue: ConfigEditAction = {
      ...action,
      successMessageWithValue: { resultField: "replyTo", message: "contact.test.sentTo" },
    };
    const answer = (replyTo: string) =>
      mock<MockWriteHandler>(async (..._args: unknown[]) => ({
        isSuccess: true,
        data: { replyTo },
      }));
    const filled = renderRow(false, answer("a@b.example"), withValue);
    fireEvent.click(filled.getByTestId("config-edit-action-send-test-button"));
    await waitFor(() =>
      expect(filled.getByTestId("config-edit-action-send-test-outcome").textContent).toBe(
        "Test sent, answer at a@b.example",
      ),
    );
    filled.unmount();
    const empty = renderRow(false, answer(""), withValue);
    fireEvent.click(empty.getByTestId("config-edit-action-send-test-button"));
    await waitFor(() =>
      expect(empty.getByTestId("config-edit-action-send-test-outcome").textContent).toBe(
        "Test sent",
      ),
    );
  });

  test("a failing handler shows the translated error text", async () => {
    const write = mock<MockWriteHandler>(async (..._args: unknown[]) => ({
      isSuccess: false,
      error: {
        code: "unprocessable",
        httpStatus: 422,
        i18nKey: "contact.errors.chat",
        message: "chat missing",
      },
    }));
    const view = renderRow(false, write);
    fireEvent.click(view.getByTestId("config-edit-action-send-test-button"));
    await waitFor(() =>
      expect(view.getByTestId("config-edit-action-send-test-outcome").textContent).toBe(
        "Chat id missing",
      ),
    );
  });

  test("the button is disabled with a save-first hint while the form is dirty", () => {
    const write = mock<MockWriteHandler>(async (..._args: unknown[]) => ({
      isSuccess: true,
      data: {},
    }));
    const view = renderRow(true, write);
    const button = view.getByTestId("config-edit-action-send-test-button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(view.getByTestId("config-edit-action-send-test-hint").textContent).toBe("Save first");
    fireEvent.click(button);
    expect(write.mock.calls).toHaveLength(0);
  });
});
