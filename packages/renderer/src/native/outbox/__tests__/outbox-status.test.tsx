import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { createMockDispatcher } from "../../../testing.ts";
import { cleanup, render, screen, waitFor } from "../../../web/__tests__/test-utils.tsx";
import type { NativeFileStore, NativeNetwork } from "../../system-controls.ts";
import { mockSafeAreaContext } from "../../test-setup/safe-area-mock.ts";
import { fakeDisk, fakeFileStore, manualSchedule } from "./fake-file-store.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });
await import("../../test-setup/react-native-web-alias.ts");
const { Alert } = await import("react-native");
const { OutboxProvider, useOutbox } = await import("../outbox-context.tsx");
const { OutboxStatusFrame } = await import("../outbox-status.tsx");
const { useSignOutQuestion } = await import("../../sign-out-question.ts");
const { createNativeFileServer } = await import("../../file-server.ts");
type Sender = import("../outbox-runner.ts").OutboxSender;

afterEach(cleanup);

const swipes: { id: string; label: string }[][] = [];
function RecordingSwipeRow({
  actions,
  children,
}: {
  readonly actions: readonly { id: string; label: string }[];
  readonly children: ReactNode;
}): ReactElement {
  swipes.push([...actions]);
  return <div>{children}</div>;
}

function fakeNetwork(initiallyOnline: boolean) {
  let online = initiallyOnline;
  const listeners = new Set<(value: boolean) => void>();
  const network: NativeNetwork = {
    isOnline: async () => online,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    network,
    set: (value: boolean) => {
      online = value;
      for (const listener of listeners) listener(value);
    },
  };
}

const fileServer = createNativeFileServer({
  serverUrl: "http://srv",
  fetchWithToken: async () => new Response(null),
  getToken: () => undefined,
});

function Capture(): ReactNode {
  const outbox = useOutbox();
  return (
    <button
      type="button"
      onClick={() =>
        void outbox.enqueue({
          kind: "Inspection",
          payload: { n: 1 },
          title: "Heizung ausgefallen",
        })
      }
    >
      capture
    </button>
  );
}

function EnqueueProbe({ onFailure }: { readonly onFailure: (error: unknown) => void }): ReactNode {
  const outbox = useOutbox();
  return (
    <button
      type="button"
      onClick={() => {
        outbox.enqueue({ kind: "Inspection", payload: null }).catch(onFailure);
      }}
    >
      probe
    </button>
  );
}

function SignOut({ onSignOut }: { readonly onSignOut: () => void }): ReactNode {
  const ask = useSignOutQuestion();
  return (
    <button type="button" onClick={() => ask(onSignOut)}>
      sign out
    </button>
  );
}

function app(options: {
  readonly fileStore: NativeFileStore | undefined;
  readonly network: NativeNetwork;
  readonly userId?: string;
  readonly tenantId?: string;
  readonly senders?: Readonly<Record<string, Sender>>;
  readonly onSignOut?: () => void;
}): ReactElement {
  return (
    <OutboxProvider
      userId={options.userId ?? "user-a"}
      tenantId={options.tenantId ?? "tenant-1"}
      senders={options.senders}
      dispatcher={createMockDispatcher()}
      fileServer={fileServer}
      fileStore={options.fileStore}
      network={options.network}
      schedule={manualSchedule().schedule}
    >
      <OutboxStatusFrame>
        <Capture />
        <SignOut onSignOut={options.onSignOut ?? (() => undefined)} />
      </OutboxStatusFrame>
    </OutboxProvider>
  );
}

describe("outbox status line", () => {
  test("offline, a capture shows at once as waiting for the network and goes out when it returns", async () => {
    const net = fakeNetwork(false);
    const sent: string[] = [];
    render(
      app({
        fileStore: fakeFileStore(fakeDisk()),
        network: net.network,
        senders: {
          Inspection: async (item) => {
            sent.push(item.id);
            return "sent";
          },
        },
      }),
    );
    await screen.findByText("No connection");
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await screen.findByText("No connection · 1 entry waits for the network");
    expect(sent).toEqual([]);

    net.set(true);
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId("outbox-status-line")).toBeNull());
  });

  test("the list shows a failed entry; Try again sends it, Delete asks first", async () => {
    const net = fakeNetwork(true);
    let answer: "failed" | "sent" = "failed";
    const alert = spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(
      app({
        fileStore: fakeFileStore(fakeDisk()),
        network: net.network,
        senders: {
          Inspection: async () =>
            answer === "failed" ? { failed: "kumiko.native.outbox.error.unexpected" } : "sent",
        },
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await userEvent.click(await screen.findByText("1 entry not sent"));
    await screen.findByText("Sending failed unexpectedly.");

    const [retry] = await screen.findAllByRole("button", { name: "Try again" });
    const [remove] = screen.getAllByRole("button", { name: "Delete" });
    if (retry === undefined || remove === undefined)
      throw new Error("no actions for the failed entry");
    await userEvent.click(remove);
    expect(alert.mock.calls[0]?.[0]).toBe("Delete this entry?");

    answer = "sent";
    await userEvent.click(retry);
    await waitFor(() => expect(screen.queryByTestId("outbox-status-line")).toBeNull());
    alert.mockRestore();
  });

  test("a failed entry is listed under the start of its text, not under its kind", async () => {
    const net = fakeNetwork(true);
    render(
      app({
        fileStore: fakeFileStore(fakeDisk()),
        network: net.network,
        senders: { Inspection: async () => ({ failed: "kumiko.native.outbox.error.unexpected" }) },
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await userEvent.click(await screen.findByText("1 entry not sent"));
    await screen.findByText("Heizung ausgefallen");
  });

  test("an entry cut off while the server hung is listed as waiting for the network, not as failed", async () => {
    const net = fakeNetwork(true);
    render(
      app({
        fileStore: fakeFileStore(fakeDisk()),
        network: net.network,
        senders: {
          Inspection: async () => {
            throw new DOMException("The operation was aborted", "AbortError");
          },
        },
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await userEvent.click(await screen.findByTestId("outbox-status-line"));
    await screen.findByText(/^No connection to the server\./);
  });

  test("in the iPhone system look a failed entry is a grouped cell with swipe actions, not a card with buttons", async () => {
    const { Platform } = await import("react-native");
    const { SystemControlsContext } = await import("../../system-controls.ts");
    const before = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    try {
      const net = fakeNetwork(true);
      render(
        <SystemControlsContext
          value={{
            SwipeRow: RecordingSwipeRow,
          }}
        >
          {app({
            fileStore: fakeFileStore(fakeDisk()),
            network: net.network,
            senders: {
              Inspection: async () => ({ failed: "kumiko.native.outbox.error.unexpected" }),
            },
          })}
        </SystemControlsContext>,
      );
      await userEvent.click(screen.getByRole("button", { name: "capture" }));
      await userEvent.click(await screen.findByText("1 entry not sent"));
      await screen.findByText("Heizung ausgefallen");
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(swipes.at(-1)?.map((action) => action.label)).toEqual(["Delete", "Send again"]);
    } finally {
      Object.defineProperty(Platform, "OS", { value: before, configurable: true });
    }
  });

  test("without a swipe row the system look keeps the buttons, so Delete stays reachable", async () => {
    const { Platform } = await import("react-native");
    const before = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    try {
      const net = fakeNetwork(true);
      render(
        app({
          fileStore: fakeFileStore(fakeDisk()),
          network: net.network,
          senders: {
            Inspection: async () => ({ failed: "kumiko.native.outbox.error.unexpected" }),
          },
        }),
      );
      await userEvent.click(screen.getByRole("button", { name: "capture" }));
      await userEvent.click(await screen.findByText("1 entry not sent"));
      await screen.findByRole("button", { name: "Delete" });
      screen.getByRole("button", { name: "Try again" });
    } finally {
      Object.defineProperty(Platform, "OS", { value: before, configurable: true });
    }
  });

  test("another user never sees the entries", async () => {
    const disk = fakeDisk();
    const net = fakeNetwork(false);
    render(app({ fileStore: fakeFileStore(disk), network: net.network }));
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await screen.findByText("No connection · 1 entry waits for the network");
    cleanup();

    render(app({ fileStore: fakeFileStore(disk), network: net.network, userId: "user-b" }));
    await screen.findByText("No connection");
    expect(screen.queryByText(/waits for the network/)).toBeNull();
  });

  test("the same person in another tenant never sees the entries", async () => {
    const disk = fakeDisk();
    const net = fakeNetwork(false);
    render(app({ fileStore: fakeFileStore(disk), network: net.network }));
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await screen.findByText("No connection · 1 entry waits for the network");
    cleanup();

    render(app({ fileStore: fakeFileStore(disk), network: net.network, tenantId: "tenant-2" }));
    await screen.findByText("No connection");
    expect(screen.queryByText(/waits for the network/)).toBeNull();
  });
});

describe("sign-out with waiting entries", () => {
  test("asks one question with count and consequence, and deletes them after yes", async () => {
    const disk = fakeDisk();
    const net = fakeNetwork(false);
    const onSignOut = mock(() => undefined);
    const alert = spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(app({ fileStore: fakeFileStore(disk), network: net.network, onSignOut }));
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await userEvent.click(screen.getByRole("button", { name: "capture" }));
    await screen.findByText("No connection · 2 entries wait for the network");

    await userEvent.click(screen.getByRole("button", { name: "sign out" }));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[0]).toBe(
      "2 entries have not been sent and will be deleted from this device. Sign out anyway?",
    );
    expect(onSignOut).not.toHaveBeenCalled();

    const buttons: unknown = alert.mock.calls[0]?.[2];
    const pressYes: unknown = Array.isArray(buttons)
      ? Reflect.get(Object(buttons[1]), "onPress")
      : undefined;
    if (typeof pressYes !== "function") throw new Error("the question has no yes button");
    pressYes();
    await waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(1));
    expect([...disk.files.keys()].filter((name) => name.startsWith("outbox-"))).toEqual([]);
    alert.mockRestore();
  });

  test("without waiting entries the usual question stays", async () => {
    const onSignOut = mock(() => undefined);
    const alert = spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(
      app({ fileStore: fakeFileStore(fakeDisk()), network: fakeNetwork(true).network, onSignOut }),
    );
    await userEvent.click(screen.getByRole("button", { name: "sign out" }));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]?.[0]).toBe("Sign out?");
    expect(onSignOut).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  test("without a file store, enqueue rejects with a named error", async () => {
    let failure: unknown;
    render(
      <OutboxProvider
        userId="user-a"
        tenantId="tenant-1"
        senders={undefined}
        dispatcher={createMockDispatcher()}
        fileServer={fileServer}
        fileStore={undefined}
        network={undefined}
      >
        <EnqueueProbe
          onFailure={(error) => {
            failure = error;
          }}
        />
      </OutboxProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "probe" }));
    await waitFor(() => expect(failure).toBeInstanceOf(Error));
    expect(failure instanceof Error ? failure.name : "").toBe("OutboxUnavailableError");
  });
});
