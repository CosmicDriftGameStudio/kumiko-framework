import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps } from "react";
import { buildFormSchema } from "../../app/form-schema.ts";
import type { Dispatcher, DispatcherError } from "../../headless/index.ts";
import { DispatcherProvider, RenderEdit } from "../../index.ts";
import { act, createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const entity = {
  fields: { title: { type: "text", required: true }, notes: { type: "text", required: true } },
} as unknown as EntityDefinition;

const editScreen: EntityEditScreenDefinition = {
  id: "tasks:screen:task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "Basics", columns: 1, fields: ["title", "notes"] }] },
};

type Values = { title: string; notes: string };

const locked: DispatcherError = {
  code: "unprocessable",
  httpStatus: 422,
  i18nKey: "errors.validation.custom",
  message: "locked",
};

const refusingWith = (error: DispatcherError): Dispatcher =>
  createMockDispatcher({ write: async () => ({ isSuccess: false, error }) });

function renderForm(
  dispatcher: Dispatcher,
  initial: Values,
  onDelete?: ComponentProps<typeof RenderEdit<Values>>["onDelete"],
): void {
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <RenderEdit<Values>
        screen={editScreen}
        entity={entity}
        featureName="tasks"
        initial={initial}
        schema={buildFormSchema(entity, editScreen, "create")}
        writeCommand="task:create"
        {...(onDelete !== undefined && { onDelete })}
      />
    </DispatcherProvider>,
  );
}

function inputOf(field: string): HTMLInputElement {
  return screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
}

async function submit(): Promise<void> {
  await act(async () => {
    fireEvent.submit(screen.getByTestId("render-edit-form"));
    await Promise.resolve();
  });
}

const originalScrollIntoView = Element.prototype.scrollIntoView;
let scrolled: Element[] = [];

beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

async function expectOnlyBannerScrolledIntoView(): Promise<void> {
  const banner = await screen.findByTestId("render-edit-form-error");
  await waitFor(() => expect(scrolled.length).toBeGreaterThan(0));
  expect(scrolled.every((element) => element.contains(banner))).toBe(true);
}

describe("focus the first invalid field after a failed submit", () => {
  test("client-side validation moves focus to the first invalid field and scrolls it into view", async () => {
    renderForm(createMockDispatcher(), { title: "", notes: "" });
    await submit();
    await waitFor(() => expect(document.activeElement).toBe(inputOf("title")));
    expect(scrolled).toContain(inputOf("title"));
  });

  test("server-side field errors focus the first invalid field again on the next failed submit", async () => {
    const fields = [{ path: "notes", code: "custom", i18nKey: "errors.validation.custom" }];
    const invalid = { ...locked, code: "validation_failed", details: { fields } } as const;
    renderForm(refusingWith(invalid), { title: "Ok", notes: "x" });
    await submit();
    await waitFor(() => expect(document.activeElement).toBe(inputOf("notes")));

    inputOf("title").focus();
    await submit();
    await waitFor(() => expect(document.activeElement).toBe(inputOf("notes")));
  });

  test("a refusal no field can show scrolls the error banner into view", async () => {
    renderForm(refusingWith(locked), { title: "Ok", notes: "x" });
    await submit();
    await expectOnlyBannerScrolledIntoView();
  });

  test("a rejected delete brings the banner into view, not a field that is still invalid", async () => {
    renderForm(createMockDispatcher(), { title: "", notes: "x" }, () => locked);
    await submit();
    await waitFor(() => expect(scrolled).toEqual([inputOf("title")]));
    scrolled.length = 0;
    fireEvent.click(screen.getByTestId("render-edit-delete"));
    fireEvent.click(await screen.findByTestId("render-edit-delete-dialog-confirm"));
    await expectOnlyBannerScrolledIntoView();
  });
});
