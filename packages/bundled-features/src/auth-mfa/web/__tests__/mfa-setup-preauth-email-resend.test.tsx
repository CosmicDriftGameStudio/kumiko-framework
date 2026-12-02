import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { defaultTranslations as emailPasswordTranslations } from "../../../auth-email-password/web/i18n.ts";
import { defaultTranslations } from "../i18n.ts";
import { MfaSetupPreauthScreen } from "../mfa-setup-preauth-screen.tsx";

const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[defaultTranslations, emailPasswordTranslations]}
      >
        {children}
      </LocaleProvider>
    </PrimitivesProvider>
  );
}

const startCalls = { count: 0 };

beforeEach(() => {
  startCalls.count = 0;
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/query") {
      return Response.json({ data: { factors: ["email"] } });
    }
    startCalls.count += 1;
    return Response.json({
      isSuccess: true,
      data: { setupToken: `setup-${startCalls.count}`, maskedEmail: "j•••@example.com" },
    });
  }) as unknown as typeof fetch;
});

describe("MfaSetupPreauthScreen e-mail step", () => {
  test("a new code can be requested, after the countdown that follows each send", async () => {
    render(
      <Wrapper>
        <MfaSetupPreauthScreen preauthSetupToken="preauth-1" accountLabel="user@example.com" />
      </Wrapper>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Code by e-mail" }));

    const waiting = await screen.findByRole("button", { name: /^Send a new code \(\d+ s\)$/ });
    expect((waiting as HTMLButtonElement).disabled).toBe(true);
    expect(startCalls.count).toBe(1);
  });
});
