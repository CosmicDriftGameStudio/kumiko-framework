import { afterEach, describe, expect, test } from "bun:test";
import type { ConfigEditAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { ConfigEditActionRow } from "../../app/config-edit-action-row.tsx";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, createMockDispatcher, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");

afterEach(cleanup);

const action: ConfigEditAction = {
  id: "send-test",
  handler: "helpdesk:write:send-test",
  label: "Test message",
  buttonLabel: "Send test",
  afterField: "chat",
  successMessage: "Sent",
};

describe("ConfigEditActionRow on native", () => {
  test("the save-first reason shows once while the form is dirty", () => {
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()}>
        <DispatcherProvider dispatcher={createMockDispatcher({})}>
          <PrimitivesProvider value={createNativePrimitives()}>
            <ConfigEditActionRow action={action} dirty />
          </PrimitivesProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );
    expect(screen.getAllByText("kumiko.configEdit.action.saveFirst")).toHaveLength(1);
  });
});
