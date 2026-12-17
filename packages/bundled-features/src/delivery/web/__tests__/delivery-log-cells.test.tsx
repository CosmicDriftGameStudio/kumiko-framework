import { describe, expect, test } from "bun:test";
import {
  type ColumnRendererProps,
  createStaticLocaleResolver,
  formatWhen,
  LocaleProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { DELIVERY_I18N } from "../../i18n.ts";
import { DeliveryChannelCell } from "../delivery-channel-cell.tsx";
import { DeliveryErrorCell } from "../delivery-error-cell.tsx";
import { DeliveryStatusCell } from "../delivery-status-cell.tsx";
import { DeliveryTimeCell } from "../delivery-time-cell.tsx";
import { DeliveryTypeCell } from "../delivery-type-cell.tsx";

const appBundle = translationsByLocaleFromKeys({
  "orders.notification.assigned": { en: "Order assigned" },
});
const fallbackBundles = [translationsByLocaleFromKeys(DELIVERY_I18N), appBundle];

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={fallbackBundles}>
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

function cell(
  Cell: (props: ColumnRendererProps) => ReactNode,
  field: string,
  value: string | null,
): ReactNode {
  return (
    <Wrapper>
      <Cell value={value} row={{ [field]: value }} column={{ field }} />
    </Wrapper>
  );
}

describe("delivery log cells", () => {
  test("type: a notification QN uses the app label, else the short name", () => {
    render(cell(DeliveryTypeCell, "type", "orders:notify:assigned"));
    screen.getByText("Order assigned");
    render(cell(DeliveryTypeCell, "type", "orders:notify:unlabeled"));
    screen.getByText("unlabeled");
    render(cell(DeliveryTypeCell, "type", "something-else"));
    screen.getByText("something-else");
  });

  test("channel: translated when registered, raw otherwise", () => {
    const withLabels = translationsByLocaleFromKeys({ "delivery.channel.push": { en: "Push" } });
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={[withLabels]}>
        <PrimitivesProvider value={defaultPrimitives}>
          <DeliveryChannelCell
            value="push"
            row={{ channel: "push" }}
            column={{ field: "channel" }}
          />
        </PrimitivesProvider>
      </LocaleProvider>,
    );
    screen.getByText("Push");
    render(cell(DeliveryChannelCell, "channel", "carrier-pigeon"));
    screen.getByText("carrier-pigeon");
  });

  test("status: translated text, raw for unknown", () => {
    render(cell(DeliveryStatusCell, "status", "failed"));
    screen.getByText("Failed");
    render(cell(DeliveryStatusCell, "status", "weird"));
    screen.getByText("weird");
  });

  test("status: one plain word from status, confirmation and error", () => {
    const words: ReadonlyArray<[Record<string, unknown>, string]> = [
      [{ status: "sent", confirmed: true }, "Delivered"],
      [{ status: "sent", confirmed: null }, "Sent"],
      [{ status: "queued", error: null }, "Waiting"],
      [{ status: "queued", error: "held" }, "On hold"],
      [{ status: "skipped", error: "held" }, "On hold"],
      [{ status: "skipped", error: "opted_out" }, "Not sent"],
      [{ status: "failed", confirmed: true, error: "send_failed" }, "Undeliverable"],
      [{ status: "failed", error: "undeliverable" }, "Undeliverable"],
      [{ status: "failed", error: "send_failed" }, "Failed"],
    ];
    for (const [row, label] of words) {
      const view = render(
        <Wrapper>
          <DeliveryStatusCell value={row["status"]} row={row} column={{ field: "status" }} />
        </Wrapper>,
      );
      screen.getByText(label);
      view.unmount();
    }
  });

  test("error: code label, http status parameter, raw unknown, empty for null", () => {
    render(cell(DeliveryErrorCell, "error", "send_failed"));
    screen.getByText("Sending failed");
    render(cell(DeliveryErrorCell, "error", "http_503"));
    screen.getByText("HTTP 503");
    render(cell(DeliveryErrorCell, "error", "legacy text"));
    screen.getByText("legacy text");
    render(
      <Wrapper>
        <DeliveryErrorCell
          value="no_address"
          row={{ error: "no_address", channel: "push" }}
          column={{ field: "error" }}
        />
      </Wrapper>,
    );
    screen.getByText("No device signed in");
    const empty = render(cell(DeliveryErrorCell, "error", null));
    expect(empty.container.textContent).toBe("");
  });

  test("time: formatted with formatWhen", () => {
    const iso = "2026-10-04T10:15:00Z";
    render(cell(DeliveryTimeCell, "createdAt", iso));
    screen.getByText(formatWhen(iso));
  });
});
