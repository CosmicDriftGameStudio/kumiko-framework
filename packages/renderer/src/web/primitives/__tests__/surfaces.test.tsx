// Cards, bands, sections, toasts and the secret reveal: what their props do to the markup.

import { describe, expect, spyOn, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode/lib/browser.js";
import type { ComponentProps } from "react";
import { Card, classesOf, Section } from "../../__tests__/_primitives-helpers.tsx";
import { render, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";
import { ToastProvider } from "../toast.tsx";

const { MetricBand, FillContainer, SecretReveal } = defaultPrimitives;

describe("Card", () => {
  test("headerPadding flush drops the header inset", () => {
    render(
      <Card slots={{ title: "Parts" }} options={{ headerPadding: "flush" }} testId="card">
        body
      </Card>,
    );
    const header = screen.getByText("Parts").closest("[class*='px-0']");
    expect(header?.className).toContain("pt-1");
    expect(header?.className).not.toContain("px-[var(--card-padding)]");
  });

  test("dataAttributes cannot override the internal data-slot marker", () => {
    const { container } = render(<Card dataAttributes={{ "data-slot": "x" }}>body</Card>);
    expect(container.querySelector('[data-slot="card"]')).not.toBeNull();
  });
});

test("MetricBand splitPart lead drops the bottom padding, tiles the top", () => {
  render(
    <>
      <MetricBand testId="lead" splitPart="lead">
        {undefined}
      </MetricBand>
      <MetricBand testId="tiles" splitPart="tiles">
        {undefined}
      </MetricBand>
    </>,
  );
  expect(classesOf("lead")).toContain("pb-0");
  expect(classesOf("tiles")).toContain("pt-3");
  expect(classesOf("tiles")).not.toContain("pt-3.5");
});

test("Section titleOnNarrow false hides the title below sm", () => {
  render(
    <Section title="Details" titleOnNarrow={false} testId="sec">
      x
    </Section>,
  );
  const title = screen.getByText("Details").closest("[data-section-title]");
  expect(title?.className).toContain("max-sm:hidden");
});

test("FillContainer dataAttributes land on the container", () => {
  render(
    <FillContainer testId="box" dataAttributes={{ "data-footer-align": "start" }}>
      x
    </FillContainer>,
  );
  expect(screen.getByTestId("box").getAttribute("data-footer-align")).toBe("start");
});

describe("toast viewport above the sticky footer", () => {
  const STYLES_CSS = resolve(dirname(fileURLToPath(import.meta.url)), "../../styles.css");

  test("the viewport offsets by --shell-footer-height instead of a fixed length", () => {
    render(<ToastProvider>{null}</ToastProvider>);
    const viewport = screen.getByRole("list");
    expect(viewport.className).toContain("sm:bottom-(--shell-footer-height)");
    expect(viewport.className).not.toContain("sm:bottom-16");
  });

  test("the variable is 0 by default and set while a pinned footer is on the page", async () => {
    const css = await readFile(STYLES_CSS, "utf8");
    expect(css).toMatch(/:root \{[^}]*--shell-footer-height: 0px/);
    expect(css).toMatch(
      /:root:has\(\[data-kumiko-sticky-footer\]\)\s*\{[^}]*--shell-footer-height: 4rem/,
    );
  });
});

describe("SecretReveal", () => {
  type SecretValue = ComponentProps<typeof SecretReveal>["values"][number];

  const secret = (value: string, extra: Partial<SecretValue> = {}): SecretValue => ({
    label: "Token",
    value,
    copyable: false,
    multiline: false,
    ...extra,
  });

  function reveal(...values: SecretValue[]): HTMLElement {
    render(<SecretReveal values={values} copyLabel="Copy" copiedLabel="Copied" testId="reveal" />);
    return screen.getByTestId("reveal");
  }

  test("without qr the value renders as text", () => {
    const shown = reveal(secret("kpat_secret"));
    expect(shown.textContent).toContain("kpat_secret");
    expect(shown.querySelector("svg")).toBeNull();
  });

  test("with qr a scannable code replaces the text", async () => {
    const uri = "otpauth://totp/Example:alice?secret=ABC&issuer=Example";
    const shown = reveal(secret(uri, { qr: true }));
    await waitFor(() => expect(shown.querySelector("svg")).not.toBeNull());
    expect(shown.textContent).not.toContain("otpauth://");
  });

  test("a failing QR encoder falls back to the plain value", async () => {
    const encoder = spyOn(QRCode, "toString").mockImplementation(() =>
      Promise.reject(new Error("encode failed")),
    );
    try {
      const shown = reveal(secret("plain-fallback", { qr: true }));
      await waitFor(() => expect(shown.textContent).toContain("plain-fallback"));
      expect(shown.querySelector("svg")).toBeNull();
    } finally {
      encoder.mockRestore();
    }
  });

  test("a path of this app is shown as the full address", () => {
    const shown = reveal(secret("/api/mcp", { copyable: true, open: "appUrl" }));
    expect(shown.textContent).toContain(new URL("/api/mcp", window.location.href).href);
  });

  test("two values sharing a label render separately without a duplicate-key warning", () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const shown = reveal(secret("first-value"), secret("second-value"));
      expect(shown.textContent).toContain("first-value");
      expect(shown.textContent).toContain("second-value");
      const messages = consoleError.mock.calls.map(([message]) => String(message));
      expect(messages.filter((message) => message.includes("same key"))).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });
});
