// The create dialog is named like the form it hosts, with "New" only when the screen has no name.

import { describe, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement, ReactNode } from "react";
import { ReferenceCreateDialog } from "../../components/reference-create-dialog.tsx";
import { createStaticLocaleResolver, DispatcherProvider, LocaleProvider } from "../../index.ts";
import { createMockDispatcher, render, screen } from "./test-utils.tsx";

const entity = {
  fields: { name: { type: "text" } },
} as unknown as EntityDefinition;

const createScreen: EntityEditScreenDefinition = {
  id: "component-create",
  type: "entityEdit",
  entity: "component",
  layout: { sections: [{ fields: ["name"] }] },
};

function Locale({
  messages,
  children,
}: {
  readonly messages: Record<string, string>;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de" })}
      fallbackBundles={[{ de: { "kumiko.actions.create": "Neu", ...messages } }]}
    >
      {children}
    </LocaleProvider>
  );
}

function dialog(messages: Record<string, string>): ReactElement {
  return (
    <Locale messages={messages}>
      <DispatcherProvider dispatcher={createMockDispatcher({})}>
        <ReferenceCreateDialog
          open
          onClose={() => undefined}
          onCreated={() => undefined}
          featureName="status"
          screen={createScreen}
          entity={entity}
        />
      </DispatcherProvider>
    </Locale>
  );
}

describe("ReferenceCreateDialog title", () => {
  test("carries the name of the form", () => {
    render(dialog({ "screen:component-create.title": "Komponente" }));
    screen.getByRole("dialog", { name: "Komponente" });
  });

  test("falls back to New when the screen has no name", () => {
    render(dialog({}));
    screen.getByRole("dialog", { name: "Neu" });
  });
});
