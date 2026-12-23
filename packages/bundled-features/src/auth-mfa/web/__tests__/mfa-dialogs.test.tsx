import { describe, expect, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactElement, type ReactNode, useState } from "react";
import { defaultTranslations } from "../i18n.ts";
import { MfaDisableDialog } from "../mfa-disable-dialog.tsx";
import { MfaRegenerateRecoveryDialog } from "../mfa-regenerate-recovery-dialog.tsx";

type WriteCall = { readonly type: string; readonly payload: unknown };

function makeDispatcher(calls: WriteCall[]): Dispatcher {
  return createMockDispatcher({
    write: async (type: string, payload: unknown) => {
      calls.push({ type, payload });
      return { isSuccess: true, data: { disabled: true, recoveryCodes: [] } };
    },
  });
}

function renderWith(ui: ReactElement, dispatcher: Dispatcher): void {
  render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[defaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher}>{ui}</DispatcherProvider>
      </LocaleProvider>
    </PrimitivesProvider>,
  );
}

const noop = () => {};

function disableDialog(): ReactElement {
  return <MfaDisableDialog open onOpenChange={noop} onDisabled={noop} onError={noop} />;
}

function regenerateDialog(): ReactElement {
  return (
    <MfaRegenerateRecoveryDialog open onOpenChange={noop} onRegenerated={noop} onError={noop} />
  );
}

const appCodeInput = () => screen.getByLabelText(/^Code from your authenticator app/);

function click(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function expectSentCode(calls: readonly WriteCall[], code: string): Promise<void> {
  await waitFor(() => {
    expect(calls).toHaveLength(1);
  });
  expect(calls[0]?.payload).toEqual({ code });
}

describe("MFA code dialogs", () => {
  test.each<[string, () => ReactElement, string]>([
    ["MfaDisableDialog", disableDialog, "Disable"],
    ["MfaRegenerateRecoveryDialog", regenerateDialog, "Generate new codes"],
  ])("%s: code field focused, sends only after confirming", async (_name, dialog, confirm) => {
    const calls: WriteCall[] = [];
    renderWith(dialog(), makeDispatcher(calls));

    const input = appCodeInput();
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "123456" } });
    expect(calls).toHaveLength(0);

    click(confirm);
    await expectSentCode(calls, "123456");
  });
});

describe("MfaDisableDialog", () => {
  test("Toggle switches to a recovery-code text field and back", () => {
    renderWith(disableDialog(), makeDispatcher([]));

    click("Use a recovery code instead");
    const recovery = screen.getByLabelText(/^Recovery code/);
    expect(document.activeElement).toBe(recovery);
    fireEvent.change(recovery, { target: { value: "abcd-efgh" } });
    expect(recovery).toHaveProperty("value", "abcd-efgh");

    click("Use the code from your app");
    expect(appCodeInput()).toHaveProperty("value", "");
  });
});

function ReopenableDisableDialog(): ReactNode {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      <MfaDisableDialog open={open} onOpenChange={setOpen} onDisabled={noop} onError={noop} />
    </>
  );
}

describe("MfaDisableDialog reopening", () => {
  test("After Cancel and reopening, code mode is active", async () => {
    renderWith(<ReopenableDisableDialog />, makeDispatcher([]));

    click("Use a recovery code instead");
    screen.getByLabelText(/^Recovery code/);

    click("Cancel");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    click("reopen");

    appCodeInput();
    expect(screen.queryByLabelText(/^Recovery code/)).toBeNull();
  });
});

describe("MfaRegenerateRecoveryDialog", () => {
  test("Toggle: recovery code is sent unchanged", async () => {
    const calls: WriteCall[] = [];
    renderWith(regenerateDialog(), makeDispatcher(calls));

    click("Use a recovery code instead");
    fireEvent.change(screen.getByLabelText(/^Recovery code/), { target: { value: "ABCD-EFGH" } });
    click("Generate new codes");

    await expectSentCode(calls, "ABCD-EFGH");
  });
});
