import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { DispatcherProvider, RenderEdit } from "../../index.ts";
import {
  createMockDispatcher,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const entity = {
  fields: { email: { type: "text" }, code: { type: "text" } },
} as unknown as EntityDefinition;

const SCREEN: EntityEditScreenDefinition = {
  id: "demo:screen:login-edit",
  type: "entityEdit",
  entity: "login",
  layout: {
    sections: [
      {
        title: "Login",
        fields: [
          "email",
          {
            field: "code",
            codeRequest: {
              handler: "demo:write:request-code",
              label: "Send code",
              sentText: "Code sent by e-mail",
              resultField: "code",
              targetField: "code",
            },
          },
        ],
      },
    ],
  },
};

const REQUEST_HANDLER = "demo:write:request-code";

function renderLogin(requestResult: unknown) {
  const calls: Array<readonly [string, unknown]> = [];
  const write: MockWriteHandler = async (type: string, payload: unknown) => {
    calls.push([type, payload]);
    if (type === REQUEST_HANDLER) {
      return requestResult as Awaited<ReturnType<MockWriteHandler>>;
    }
    return { isSuccess: true, data: { id: "1" } };
  };
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ write })}>
      <RenderEdit
        screen={SCREEN}
        entity={entity}
        featureName="demo"
        initial={{ email: "a@b.c", code: "" }}
        writeCommand="login:create"
      />
    </DispatcherProvider>,
  );
  return calls;
}

function codeInput(): HTMLInputElement {
  const input = screen.getByTestId("field-code").querySelector("input");
  if (!input) throw new Error("expected the code input");
  return input;
}

describe("codeRequest", () => {
  test("calls the handler once with an empty payload, fills the target field, shows the sent hint and does not submit", async () => {
    const calls = renderLogin({ isSuccess: true, data: { code: "482913" } });
    expect(screen.queryByTestId("field-code-request-sent-code")).toBeNull();

    await userEvent.setup().click(screen.getByTestId("field-code-request-code"));

    await waitFor(() => expect(codeInput().value).toBe("482913"));
    expect(screen.getByTestId("field-code-request-sent-code").textContent).toBe(
      "Code sent by e-mail",
    );
    expect(calls).toEqual([[REQUEST_HANDLER, {}]]);
  });

  test("the button stays usable for a new code", async () => {
    renderLogin({ isSuccess: true, data: { code: "111111" } });
    const user = userEvent.setup();

    await user.click(screen.getByTestId("field-code-request-code"));
    await waitFor(() => expect(codeInput().value).toBe("111111"));

    expect((screen.getByTestId("field-code-request-code") as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  test("a failed call shows an error, leaves the target empty and shows no sent hint", async () => {
    renderLogin({
      isSuccess: false,
      error: { code: "handler_failed", message: "boom", details: {} },
    });

    await userEvent.setup().click(screen.getByTestId("field-code-request-code"));

    await waitFor(() => screen.getByTestId("field-code-request-error-code"));
    expect(codeInput().value).toBe("");
    expect(screen.queryByTestId("field-code-request-sent-code")).toBeNull();
  });

  test("a result without a string counts as a failed call", async () => {
    renderLogin({ isSuccess: true, data: { code: 42 } });

    await userEvent.setup().click(screen.getByTestId("field-code-request-code"));

    await waitFor(() => screen.getByTestId("field-code-request-error-code"));
    expect(codeInput().value).toBe("");
  });
});
