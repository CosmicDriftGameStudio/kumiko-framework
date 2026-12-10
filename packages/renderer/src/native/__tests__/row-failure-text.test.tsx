import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import { WriteFailedError } from "../../app/write-failed-error.ts";
import type { DispatcherError } from "../../headless/index.ts";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Pressable, Text } = await import("react-native");
const { NativeToastHost } = await import("../toast.tsx");
const { failureTextOf, useReportRowFailure } = await import("../row-actions.ts");

afterEach(cleanup);

const GENERIC = String(kumikoDefaultTranslations["en"]?.["errors.unprocessable"] ?? "");

function refusal(reason: string): WriteFailedError {
  const error: DispatcherError = {
    code: "unprocessable",
    httpStatus: 422,
    i18nKey: "errors.unprocessable",
    message: `unprocessable: ${reason}`,
    details: { reason },
  };
  return new WriteFailedError(error, error.message);
}

function Reporter({ error }: { readonly error: unknown }): ReactNode {
  const report = useReportRowFailure();
  return (
    <Pressable role="button" testID="fail" onPress={() => report(error)}>
      <Text>fail</Text>
    </Pressable>
  );
}

describe("a failed row action", () => {
  test("a reason without a translation shows the generic text, never the raw code", () => {
    render(
      <NativeToastHost>
        <Reporter error={refusal("invalid_transition")} />
      </NativeToastHost>,
    );
    fireEvent.click(screen.getByTestId("fail"));
    const toast = screen.getByTestId("toast");
    expect(GENERIC).not.toBe("");
    expect(toast.textContent).toContain(GENERIC);
    expect(toast.textContent).not.toContain("unprocessable:");
    expect(toast.textContent).not.toContain("invalid_transition");
  });

  test("a translated reason shows its text", () => {
    const translate = (key: string): string =>
      key === "orders.closed" ? "The order is closed." : key;
    expect(failureTextOf(refusal("orders.closed"), translate)).toBe("The order is closed.");
  });

  test("an error that is not from the server keeps its own message", () => {
    expect(failureTextOf(new Error("offline"), (key) => key)).toBe("offline");
  });
});
