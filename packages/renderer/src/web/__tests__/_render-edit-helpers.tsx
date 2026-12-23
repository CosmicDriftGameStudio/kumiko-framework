import { mock } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps, ReactElement } from "react";
import type { RenderEditProps } from "../../components/render-edit.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import { DispatcherProvider, ExtensionSectionsProvider, RenderEdit } from "../../index.ts";
import { defaultPrimitives, ScreenWidthProvider } from "../primitives/index.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  type MockWriteHandler,
  screen,
} from "./test-utils.tsx";

export const orderEntity = {
  fields: {
    title: { type: "text", required: true },
    count: { type: "number" },
    isUrgent: { type: "boolean" },
    notes: { type: "text" },
  },
} as unknown as EntityDefinition;

export const { Button } = defaultPrimitives;

export function makeScreen(): EntityEditScreenDefinition {
  return {
    id: "orders:screen:order-edit",
    type: "entityEdit",
    entity: "order",
    layout: {
      sections: [
        {
          title: "Basics",
          columns: 2,
          fields: [
            { field: "title", span: 2 },
            "count",
            "isUrgent",
            {
              field: "notes",
              visible: { field: "isUrgent", eq: true },
              required: { field: "isUrgent", eq: true },
            },
          ],
        },
      ],
    },
  };
}

export function makeDispatcher(writeFn?: MockWriteHandler): Dispatcher {
  return createMockDispatcher({
    write: writeFn ?? (async () => ({ isSuccess: true, data: { id: "1" } })),
  });
}

export type TestValues = {
  title: string;
  count?: number;
  isUrgent?: boolean;
  notes?: string;
  slug?: string;
};

export type EditViewOptions = {
  readonly write?: MockWriteHandler;
  /** Takes precedence over `write`. */
  readonly dispatcher?: Dispatcher;
  readonly extensions?: ComponentProps<typeof ExtensionSectionsProvider>["value"];
  readonly width?: ComponentProps<typeof ScreenWidthProvider>["width"];
};

/** RenderEdit on the order screen with its providers; a customSubmit replaces writeCommand. */
export function editView(
  props: Partial<RenderEditProps<TestValues>> = {},
  { write, dispatcher, extensions = {}, width }: EditViewOptions = {},
): ReactElement {
  return (
    <ScreenWidthProvider width={width}>
      <DispatcherProvider dispatcher={dispatcher ?? makeDispatcher(write)}>
        <ExtensionSectionsProvider value={extensions}>
          <RenderEdit<TestValues>
            screen={makeScreen()}
            entity={orderEntity}
            featureName="orders"
            initial={{ title: "", count: 0, isUrgent: false }}
            {...(props.customSubmit === undefined && { writeCommand: "order:create" })}
            {...props}
          />
        </ExtensionSectionsProvider>
      </DispatcherProvider>
    </ScreenWidthProvider>
  );
}

export const editScreen = (
  id: string,
  layout: EntityEditScreenDefinition["layout"],
  extra: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: `orders:screen:${id}`,
  type: "entityEdit",
  entity: "order",
  layout,
  ...extra,
});

export const okWrite = (id = "1") =>
  mock<MockWriteHandler>(async () => ({ isSuccess: true, data: { id } }));

// `act` flushes the state updates React makes after the submit promise resolves.
export async function flush(interaction: () => void): Promise<void> {
  await act(async () => {
    interaction();
    await Promise.resolve();
  });
}

export const submitForm = () =>
  flush(() => fireEvent.submit(screen.getByTestId("render-edit-form")));

export const fieldInput = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;

export const submitButton = () => screen.getByTestId("render-edit-submit") as HTMLButtonElement;
