import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { defaultTranslations } from "../i18n.ts";
import { MfaRecoveryCodesReveal } from "../mfa-recovery-codes-reveal.tsx";

describe("MfaRecoveryCodesReveal", () => {
  test("the copy button puts every new code on the clipboard, one per line", async () => {
    const writeText = mock(async () => undefined);
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      render(
        <PrimitivesProvider value={defaultPrimitives}>
          <LocaleProvider
            resolver={createStaticLocaleResolver({ locale: "en" })}
            fallbackBundles={[defaultTranslations]}
          >
            <MfaRecoveryCodesReveal codes={["code-1", "code-2"]} onDismiss={() => {}} />
          </LocaleProvider>
        </PrimitivesProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name: "Copy recovery codes" }));

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      expect(writeText).toHaveBeenCalledWith("code-1\ncode-2");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
});
