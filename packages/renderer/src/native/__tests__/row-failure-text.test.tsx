import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { WriteFailedError } from "../../app/write-failed-error.ts";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeToastHost } = await import("../toast.tsx");
const { failureTextOf, useReportRowFailure } = await import("../row-actions.ts");

function refusal(reason: string): WriteFailedError {
  const message = `unprocessable: ${reason}`;
  const i18nKey = "errors.unprocessable";
  const details = { reason };
  const error = { code: "unprocessable", httpStatus: 422, i18nKey, message, details };
  return new WriteFailedError(error, message);
}

function Reporter({ error }: { readonly error: unknown }): ReactNode {
  const report = useReportRowFailure();
  return (
    <button type="button" onClick={() => report(error)}>
      fail
    </button>
  );
}

describe("a failed row action", () => {
  test("a reason without a translation shows the generic text, never the raw code", () => {
    render(
      <NativeToastHost>
        <Reporter error={refusal("invalid_transition")} />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByText("fail"));
    const generic = String(kumikoDefaultTranslations["en"]?.["errors.unprocessable"] ?? "");
    expect(generic).not.toBe("");
    const toast = screen.getByTestId("toast").textContent;
    expect(toast).toContain(generic);
    expect(toast).not.toContain("unprocessable:");
    expect(toast).not.toContain("invalid_transition");
  });

  const texts: Record<string, string> = { "orders.closed": "The order is closed." };
  test.each([
    ["a translated reason shows its text", refusal("orders.closed"), "The order is closed."],
    ["an error that is not from the server keeps its message", new Error("offline"), "offline"],
  ])("%s", (_name, error, text) => {
    expect(failureTextOf(error, (key) => texts[key] ?? key)).toBe(text);
  });
});
