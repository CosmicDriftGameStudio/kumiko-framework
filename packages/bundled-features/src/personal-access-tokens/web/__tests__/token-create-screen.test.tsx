import { describe, expect, test } from "bun:test";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { fireEvent, screen, within } from "@testing-library/react";
import type { PatCreateFormData } from "../create-form-data.ts";
import { patScopeOptionKey } from "../i18n.ts";
import { TokenCreateScreen } from "../token-create-screen.tsx";
import { mount } from "./stage.tsx";

const data: PatCreateFormData = {
  kinds: [{ kind: "api", defaultDays: 90, maxDays: 3650 }],
  scopes: [
    {
      name: "incidents",
      labelKey: "app.incidents",
      levels: [
        { level: "read", summaryKey: patScopeOptionKey("incidents", "read") },
        { level: "write", summaryKey: "app.incidents.write.summary" },
      ],
    },
    {
      name: "monitors",
      labelKey: "app.monitors",
      levels: [{ level: "read", summaryKey: patScopeOptionKey("monitors", "read") }],
    },
  ],
};

describe("TokenCreateScreen", () => {
  test("offers only grantable levels, mirrors the choice and sends it", async () => {
    const writes: unknown[] = [];
    mount(
      <TokenCreateScreen />,
      createMockDispatcher({
        query: () => ({ isSuccess: true, data }),
        write: (_type, payload) => {
          writes.push(payload);
          return {
            isSuccess: true,
            data: { token: "kpat_secret", expiresAt: "2027-03-25T10:00:00Z" },
          };
        },
      }),
    );
    const summary = await screen.findByTestId("token-summary");
    expect(summary.textContent).toContain("What this token may do");
    expect(summary.textContent).toContain("No access to Incidents, Monitors and everything else");

    const monitors = screen.getByTestId("token-scope-monitors");
    expect(within(monitors).getAllByRole("radio")).toHaveLength(2);
    const incidents = screen.getByTestId("token-scope-incidents");
    fireEvent.click(within(incidents).getByRole("radio", { name: "Read and change" }));
    expect(summary.textContent).toContain("view, report and close");

    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
      target: { value: "  Reporter " },
    });
    fireEvent.click(screen.getByTestId("token-create-submit"));

    await screen.findByTestId("token-created");
    expect(writes).toEqual([
      { name: "Reporter", scopes: ["incidents:write"], kind: "api", expiresInDays: 90 },
    ]);
  });

  test("shows a sentence instead of a form without any grantable area", async () => {
    mount(
      <TokenCreateScreen />,
      createMockDispatcher({
        query: () => ({ isSuccess: true, data: { ...data, scopes: [] } }),
      }),
    );
    const notice = await screen.findByTestId("token-create-no-scopes");
    expect(notice.textContent).toContain("Your role has no access");
    expect(screen.queryByTestId("token-create-form")).toBeNull();
  });

  test("promises a reminder only for a lifetime above the lead time and names the minimum", async () => {
    mount(
      <TokenCreateScreen />,
      createMockDispatcher({
        query: () => ({ isSuccess: true, data: { ...data, reminderDaysBefore: 14 } }),
      }),
    );
    const summary = await screen.findByTestId("token-summary");
    expect(summary.textContent).toContain("We remind you");

    const days = document.getElementById("token-days") as HTMLInputElement;
    fireEvent.change(days, { target: { value: "14" } });
    expect(summary.textContent).not.toContain("We remind you");

    fireEvent.change(days, { target: { value: "0" } });
    expect(screen.getByTestId("token-create-form").textContent).toContain(
      "errors.validation.too_small",
    );
  });
});
