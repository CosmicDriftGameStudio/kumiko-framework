import { expect, spyOn, test } from "bun:test";
import { useEffect } from "react";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
} from "../../index.ts";
import { type ToastOptions, ToastProvider, useToast } from "../primitives/toast.tsx";
import { click, render, screen } from "./test-utils.tsx";

function ToastOnMount({ toasts }: { readonly toasts: readonly ToastOptions[] }) {
  const { toast } = useToast();
  useEffect(() => {
    for (const options of toasts) toast(options);
  }, [toast, toasts]);
  return null;
}

const toaster = (toasts: readonly ToastOptions[]) => (
  <ToastProvider>
    <ToastOnMount toasts={toasts} />
  </ToastProvider>
);
const showToasts = (...toasts: ToastOptions[]) => render(toaster(toasts));

test("a toast shows its title, and a description only if there is one", () => {
  showToasts({ title: "Saved", description: "Changes applied" }, { title: "Copied" });
  expect(screen.getByText("Saved").nextElementSibling?.textContent).toBe("Changes applied");
  expect(screen.getByText("Copied").nextElementSibling).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByTestId("toast-error-reference")).toBeNull();
});

// Ids once came from a state counter: two calls in one tick got the same one.
test("two toasts of the same tick stack without a duplicate React key", () => {
  const consoleError = spyOn(console, "error").mockImplementation(() => {});
  try {
    showToasts({ title: "First" }, { title: "Second" });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(consoleError.mock.calls.join()).not.toMatch(/duplicate key|two children/i);
  } finally {
    consoleError.mockRestore();
  }
});

test.each([
  [undefined, "Learn more"],
  ["Read the docs", "Read the docs"],
])("docsUrl opens in a new tab; its label %p reads %p", (docsLinkLabel, name) => {
  const docsUrl = "https://docs.kumiko.rocks/errors/stale_state";
  showToasts({ title: "Conflict", docsUrl, docsLinkLabel });
  const link = screen.getByRole("link", { name: new RegExp(name) });
  expect(link.getAttribute("href")).toBe(docsUrl);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});

test("requestId shows the error ID and copies it", async () => {
  showToasts({ title: "Failed", variant: "bad", requestId: "req-1234-abcd" });
  expect(screen.getByTestId("toast-error-reference").textContent).toContain(
    "Error ID: req-1234-abcd",
  );
  await click(screen.getByTestId("toast-error-reference-copy"));
  expect(await navigator.clipboard.readText()).toBe("req-1234-abcd");
});

test("a toast is tinted by its variant", () => {
  showToasts({ title: "Failed", variant: "bad" });
  expect(screen.getByRole("listitem").className).toContain("status-bad");
});

test("on a phone the toast starts below the shell header on an opaque surface", () => {
  showToasts({ title: "Submitted", variant: "ok" });
  const item = screen.getByRole("listitem");
  expect(item.closest("ol")?.className).toContain("top-(--shell-header-height)");
  expect(item.closest("ol")?.classList.contains("top-0")).toBe(false);
  // A see-through tint lets the header text show through the toast.
  expect(item.className).toContain("bg-status-ok-surface");
  expect(item.className).not.toContain("bg-status-ok/10");
});

function ToastButton() {
  const { toast } = useToast();
  return (
    <button type="button" onClick={() => toast({ title: "Stub" })}>
      trigger
    </button>
  );
}

test("useToast outside the provider does nothing", async () => {
  render(<ToastButton />);
  await click(screen.getByRole("button"));
  expect(screen.queryByText("Stub")).toBeNull();
});

test("the notification region is labelled in the app language", () => {
  const german = { "kumiko.toast.viewport-label": "Benachrichtigungen ({hotkey})" };
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de" })}
      fallbackBundles={[{ de: german }, kumikoDefaultTranslations]}
    >
      {toaster([{ title: "Gespeichert" }])}
    </LocaleProvider>,
  );
  expect(screen.getByRole("region").getAttribute("aria-label")).toBe("Benachrichtigungen (F8)");
});
