import { afterEach, beforeEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import type { ReactElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Linking, Share } = await import("react-native");
const { NativeCopyButton, NativeShareButton } = await import("../copy-share.tsx");
const { NativeKeyValueList } = await import("../key-value-list.tsx");
const { NativeSecretReveal } = await import("../share-panels.tsx");
const { AccountContext } = await import("../account-context.ts");
const { SystemControlsContext } = await import("../system-controls.ts");
type Controls = import("../system-controls.ts").NativeSystemControls;

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  cleanup();
  mock.restore();
  jest.useRealTimers();
});

function withControls(controls: Controls, node: ReactElement): ReactElement {
  return <SystemControlsContext value={controls}>{node}</SystemControlsContext>;
}

async function press(name: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe("CopyButton native", () => {
  test("copies the text, flips to the copied label with a success haptic, and flips back", async () => {
    const copyText = mock(async (_text: string) => {});
    const haptic = mock((_kind: string) => {});
    const onCopied = mock(() => {});
    render(
      withControls(
        { copyText, haptic },
        <NativeCopyButton text="hello" label="Copy" copiedLabel="Copied" onCopied={onCopied} />,
      ),
    );
    await press("Copy");
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(copyText).toHaveBeenCalledWith("hello");
    expect(haptic).toHaveBeenCalledWith("success");
    screen.getByRole("button", { name: "Copied" });
    await advance(2000);
    screen.getByRole("button", { name: "Copy" });
  });

  test("a clipboard that refuses leaves the label as it was", async () => {
    const copyText = mock(async (_text: string) => {
      throw new Error("denied");
    });
    const onCopied = mock(() => {});
    render(
      withControls(
        { copyText },
        <NativeCopyButton text="x" label="Copy" copiedLabel="Copied" onCopied={onCopied} />,
      ),
    );
    await press("Copy");
    expect(onCopied).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Copy" });
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });

  test("without a clipboard binding nothing is drawn and no gap is reported", () => {
    render(<NativeCopyButton text="x" label="Copy" copiedLabel="Copied" />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("ShareButton native", () => {
  test("target system hands message, title and url to the system share sheet", async () => {
    const share = spyOn(Share, "share").mockResolvedValue({
      action: "sharedAction",
      activityType: undefined,
    });
    render(
      <NativeShareButton
        target="system"
        text="Look"
        title="Title"
        url="https://x.test"
        label="Share"
      />,
    );
    await press("Share");
    expect(share).toHaveBeenCalledWith({
      message: "Look",
      title: "Title",
      url: "https://x.test",
    });
  });

  test("target whatsapp opens the chat link with the encoded text and the digits of the phone", async () => {
    const open = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    render(
      <NativeShareButton
        target="whatsapp"
        text="Hi there & you"
        phone="+49 171 2345"
        label="WhatsApp"
      />,
    );
    await press("WhatsApp");
    expect(open).toHaveBeenCalledWith("https://wa.me/491712345?text=Hi%20there%20%26%20you");
  });
});

describe("copy controls inside the display primitives", () => {
  test("a copyable secret copies its own value", async () => {
    const copyText = mock(async (_text: string) => {});
    const onCopied = mock((_value: string) => {});
    render(
      withControls(
        { copyText },
        <NativeSecretReveal
          onCopied={onCopied}
          values={[
            { label: "Token", value: "hunter2", copyable: true, multiline: false },
            { label: "Codes", value: "aaa", copyable: false, multiline: false },
          ]}
          copyLabel="Copy"
          copiedLabel="Copied"
        />,
      ),
    );
    expect(screen.getAllByRole("button", { name: /^Copy/ })).toHaveLength(1);
    await press("Copy: Token");
    expect(copyText).toHaveBeenCalledWith("hunter2");
    expect(onCopied.mock.calls).toEqual([["hunter2"]]);
    screen.getByRole("button", { name: "Copied: Token" });
    await advance(2000);
    screen.getByRole("button", { name: "Copy: Token" });
  });

  test("an address and a date are no secrets: shown without a mask, the address copied in full", async () => {
    const copyText = mock(async (_text: string) => {});
    const account = {
      user: { id: "u1", roles: [], displayName: "Kim" },
      workspaceChoice: undefined,
      entries: [],
      serverUrl: "https://app.example.com",
      onSignOut: () => {},
    };
    render(
      withControls(
        { copyText },
        <AccountContext value={account}>
          <NativeSecretReveal
            values={[
              {
                label: "Address",
                value: "/api/mcp",
                copyable: true,
                multiline: false,
                open: "appUrl",
              },
              {
                label: "Until",
                value: "March 16",
                copyable: false,
                multiline: false,
                open: "text",
              },
            ]}
            copyLabel="Copy"
            copiedLabel="Copied"
          />
        </AccountContext>,
      ),
    );
    screen.getByText("https://app.example.com/api/mcp");
    screen.getByText("March 16");
    await press("Copy: Address");
    expect(copyText).toHaveBeenCalledWith("https://app.example.com/api/mcp");
  });

  test("a copyable key-value row copies its value", async () => {
    const copyText = mock(async (_text: string) => {});
    render(
      withControls(
        { copyText },
        <NativeKeyValueList
          rows={[
            {
              key: "iban",
              label: "IBAN",
              value: "DE00",
              copyable: { label: "Copy", copiedLabel: "Copied" },
            },
            { key: "bank", label: "Bank", value: "Test" },
          ]}
        />,
      ),
    );
    await press("Copy: IBAN");
    expect(copyText).toHaveBeenCalledWith("DE00");
  });
});
