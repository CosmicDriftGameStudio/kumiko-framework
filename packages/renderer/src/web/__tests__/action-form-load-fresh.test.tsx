// A `load` form must show the stored record when opened, and must not rebuild itself after a submit.

import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const settingsForm: ActionFormScreenDefinition = {
  id: "settings",
  type: "actionForm",
  handler: "app:write:save-settings",
  fields: { domain: { type: "text", required: true } },
  layout: { sections: [{ fields: ["domain"] }] },
  load: { query: "app:query:settings", singleton: true },
};

function renderSettings(stored: { domain: string }, queries: string[]) {
  const dispatcher = createMockDispatcher({
    query: async () => {
      queries.push(stored.domain);
      return { isSuccess: true, data: { ...stored } };
    },
    write: async (_type: string, payload: unknown) => {
      stored.domain = (payload as { domain: string }).domain;
      return { isSuccess: true, data: {} };
    },
  });
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <NavProvider
        value={{
          route: { screenId: "app:screen:settings" },
          navigate: () => {},
          replace: () => {},
          hrefFor: () => "",
          searchParams: {},
          setSearchParams: () => {},
        }}
      >
        <KumikoScreen
          schema={{ featureName: "app", entities: {}, screens: [settingsForm] }}
          qn="app:screen:settings"
        />
      </NavProvider>
    </DispatcherProvider>,
  );
}

function domainInput(): HTMLInputElement {
  const input = screen.getByTestId("field-domain").querySelector("input");
  if (!input) throw new Error("expected the domain input");
  return input;
}

describe("actionForm load freshness", () => {
  test("after a successful submit the form stays put and does not reload", async () => {
    const queries: string[] = [];
    const stored = { domain: "old.example.de" };
    renderSettings(stored, queries);
    await waitFor(() => expect(domainInput().value).toBe("old.example.de"));

    const user = userEvent.setup();
    await user.clear(domainInput());
    await user.type(domainInput(), "new.example.de");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(stored.domain).toBe("new.example.de"));
    expect(screen.queryByTestId("kumiko-screen-action-form-loading")).toBeNull();
    expect(domainInput().value).toBe("new.example.de");
    expect(queries).toEqual(["old.example.de"]);
  });

  test("reopening while another view still holds the old answer loads again before showing it", async () => {
    const queries: string[] = [];
    const stored = { domain: "old.example.de" };
    const first = renderSettings(stored, queries);
    await waitFor(() => expect(domainInput().value).toBe("old.example.de"));

    stored.domain = "changed.elsewhere.de";
    first.unmount();
    renderSettings(stored, queries);

    await waitFor(() => expect(domainInput().value).toBe("changed.elsewhere.de"));
  });
});
