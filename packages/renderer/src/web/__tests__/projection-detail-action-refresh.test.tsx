// A record action on a projectionDetail must show the changed record without a reload.

import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { ToastActionNotifier } from "../app/toast-action-notifier.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const detailScreen: ProjectionDetailScreenDefinition = {
  id: "rent-detail",
  type: "projectionDetail",
  query: "rentals:query:rent:detail",
  idParam: "id",
  layout: { sections: [{ title: "Rent", fields: ["state"] }] },
  fieldLabels: { state: "rentals.detail.state" },
  actions: [
    {
      kind: "writeHandler",
      id: "terminate",
      label: "rentals.actions.terminate",
      handler: "rentals:write:rent:terminate",
    },
  ],
};

const schema: FeatureSchema = { featureName: "rentals", entities: {}, screens: [detailScreen] };

describe("projectionDetail record action", () => {
  test("shows the changed field after the action without a reload", async () => {
    let state = "active";
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { id: "rent-1", state },
      }),
      write: async () => {
        state = "terminated";
        return { isSuccess: true, data: {} };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="rentals:screen:rent-detail" entityId="rent-1" />
      </DispatcherProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("field-value-state").textContent).toBe("active"));

    await userEvent.setup().click(screen.getByTestId("render-edit-action-terminate"));

    await waitFor(() =>
      expect(screen.getByTestId("field-value-state").textContent).toBe("terminated"),
    );
  });

  function renderWithToast(dispatcher: Dispatcher): void {
    const withMessage: ProjectionDetailScreenDefinition = {
      ...detailScreen,
      actions: [
        {
          kind: "writeHandler",
          id: "terminate",
          label: "rentals.actions.terminate",
          handler: "rentals:write:rent:terminate",
          successMessage: "rentals.actions.terminate.done",
        },
      ],
    };
    render(
      <ToastProvider>
        <ToastActionNotifier>
          <DispatcherProvider dispatcher={dispatcher}>
            <KumikoScreen
              schema={{ ...schema, screens: [withMessage] }}
              qn="rentals:screen:rent-detail"
              entityId="rent-1"
            />
          </DispatcherProvider>
        </ToastActionNotifier>
      </ToastProvider>,
    );
  }

  test("shows the success message of the action", async () => {
    renderWithToast(
      createMockDispatcher({
        query: async () => ({ isSuccess: true, data: { id: "rent-1", state: "active" } }),
        write: async () => ({ isSuccess: true, data: {} }),
      }),
    );
    await userEvent.setup().click(await screen.findByTestId("render-edit-action-terminate"));

    await screen.findByText("rentals.actions.terminate.done");
  });

  test("shows no success message when the write fails", async () => {
    let writes = 0;
    renderWithToast(
      createMockDispatcher({
        query: async () => ({ isSuccess: true, data: { id: "rent-1", state: "active" } }),
        write: async () => {
          writes += 1;
          return {
            isSuccess: false,
            error: {
              code: "unprocessable",
              httpStatus: 422,
              i18nKey: "rentals.errors.locked",
              message: "locked",
            },
          };
        },
      }),
    );
    await userEvent.setup().click(await screen.findByTestId("render-edit-action-terminate"));

    await screen.findByText("locked");
    expect(writes).toBe(1);
    expect(screen.queryByText("rentals.actions.terminate.done")).toBeNull();
  });
});
