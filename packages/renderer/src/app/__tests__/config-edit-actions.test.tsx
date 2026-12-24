import { describe, expect, test } from "bun:test";
import type { ConfigEditAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import {
  act,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
} from "../../web/__tests__/test-utils.tsx";
import { ConfigEditActionRow } from "../config-edit-action-row.tsx";
import { plainPrimitives } from "./_screen-stage.tsx";

const HANDLER = "helpdesk:write:send-test";
const BUTTON = "config-edit-action-send-test-button";
const OUTCOME = "config-edit-action-send-test-outcome";
const sendTest: ConfigEditAction = {
  id: "send-test",
  handler: HANDLER,
  label: "contact.test.label",
  description: "contact.test.description",
  buttonLabel: "contact.test.button",
  afterField: "telegramChat",
  successMessage: "contact.test.sent",
};
const answersWithAddress: ConfigEditAction = {
  ...sendTest,
  successMessageWithValue: { resultField: "replyTo", message: "contact.test.sentTo" },
};
const texts = {
  "en-US": {
    "contact.test.sent": "Test sent",
    "contact.test.sentTo": "Test sent, answer at {value}",
    "contact.errors.chat": "Chat id missing",
    "kumiko.configEdit.action.saveFirst": "Save first",
  },
};
const chatMissing = {
  code: "unprocessable",
  httpStatus: 422,
  i18nKey: "contact.errors.chat",
  message: "chat missing",
};

type Answer = Awaited<ReturnType<ReturnType<typeof createMockDispatcher>["write"]>>;
const succeeded = (data = {}): Answer => ({ isSuccess: true, data });

function openRow(action = sendTest, answer = succeeded()) {
  const dispatcher = createMockDispatcher({ write: async () => answer });
  const row = (dirty: boolean) => (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[texts]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider value={plainPrimitives}>
          <ConfigEditActionRow action={action} dirty={dirty} />
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
  const view = render(row(false));
  return { dispatcher, setDirty: (dirty: boolean) => view.rerender(row(dirty)) };
}
const click = () => act(async () => void fireEvent.click(screen.getByTestId(BUTTON)));
const outcome = () => screen.queryByTestId(OUTCOME)?.textContent;

describe("ConfigEditActionRow", () => {
  test("a click calls the handler with an empty payload", async () => {
    const { dispatcher } = openRow();
    await click();
    expect(dispatcher.sent).toEqual([{ type: HANDLER, payload: {} }]);
  });

  test.each<[string, ConfigEditAction, Answer, string]>([
    ["success", sendTest, succeeded(), "Test sent"],
    [
      "a value in the result picks the longer message",
      answersWithAddress,
      succeeded({ replyTo: "a@b.example" }),
      "Test sent, answer at a@b.example",
    ],
    [
      "an empty value keeps the short one",
      answersWithAddress,
      succeeded({ replyTo: "" }),
      "Test sent",
    ],
    ["a failure", sendTest, { isSuccess: false, error: chatMissing }, "Chat id missing"],
  ])("the outcome of %s", async (_name, action, answer, text) => {
    openRow(action, answer);
    await click();
    expect(outcome()).toBe(text);
  });

  test("editing the form clears the outcome, and it does not come back after saving", async () => {
    const { setDirty } = openRow();
    await click();
    expect(outcome()).toBe("Test sent");
    setDirty(true);
    expect(outcome()).toBeUndefined();
    setDirty(false);
    expect(outcome()).toBeUndefined();
  });

  test("the button is disabled with a save-first hint while the form is dirty", async () => {
    const { dispatcher, setDirty } = openRow();
    setDirty(true);
    expect(screen.getByTestId<HTMLButtonElement>(BUTTON).disabled).toBe(true);
    expect(screen.getByTestId("config-edit-action-send-test-hint").textContent).toBe("Save first");
    await click();
    expect(dispatcher.sent).toEqual([]);
  });
});
