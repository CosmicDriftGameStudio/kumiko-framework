import { describe, expect, setSystemTime, test } from "bun:test";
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
  describe("combined email rows", () => {
    const sentAt = "2026-12-18T14:00:00Z";
    const intoRow = (collectedInto: Record<string, unknown>): Record<string, unknown> => ({
      status: "skipped",
      error: "collected_into",
      collectedInto,
    });
    const statusOf = (row: Record<string, unknown>) =>
      render(
        <Wrapper>
          <DeliveryStatusCell value={row["status"]} row={row} column={{ field: "status" }} />
        </Wrapper>,
      );

    test("a waiting notification says it waits for the combined email", () => {
      const row = { status: "queued", error: "collected" };
      statusOf(row);
      screen.getByText("Waiting");
      render(
        <Wrapper>
          <DeliveryErrorCell value="collected" row={row} column={{ field: "error" }} />
        </Wrapper>,
      );
      screen.getByText("Waiting for the combined email");
    });

    test("a waiting notification names the time the combined email goes out, in its own zone", () => {
      // 2026-12-18 04:00 UTC is 05:00 in Berlin, so 9:00 is later today.
      setSystemTime(new Date("2026-12-18T04:00:00Z"));
      try {
        const row = {
          status: "queued",
          error: "collected",
          collectedNextAt: "2026-12-18T08:00:00Z",
          collectedTimeZone: "Europe/Berlin",
        };
        render(
          <Wrapper>
            <DeliveryErrorCell value="collected" row={row} column={{ field: "error" }} />
          </Wrapper>,
        );
        screen.getByText("In the next combined email: today, 9:00 AM");
      } finally {
        setSystemTime();
      }
    });

    test("a combined email names how many notifications it holds", () => {
      const view = render(
        <Wrapper>
          <DeliveryErrorCell
            value={null}
            row={{ error: null, collectedCount: 1 }}
            column={{ field: "error" }}
          />
        </Wrapper>,
      );
      screen.getByText("1 notification");
      view.unmount();
      render(
        <Wrapper>
          <DeliveryErrorCell
            value={null}
            row={{ error: null, collectedCount: 3 }}
            column={{ field: "error" }}
          />
        </Wrapper>,
      );
      screen.getByText("3 notifications");
    });

    test("a notification inside a combined email names its time and shows what became of that email", () => {
      // 2026-12-19 08:00 UTC is 17:00 in Tokyo, the zone of the administration, and not the device's.
      setSystemTime(new Date("2026-12-20T10:00:00Z"));
      try {
        const row = {
          ...intoRow({ status: "sent", error: null, createdAt: "2026-12-19T08:00:00Z" }),
          collectedTimeZone: "Asia/Tokyo",
        };
        statusOf(row);
        screen.getByText("Sent");
        render(
          <Wrapper>
            <DeliveryErrorCell value="collected_into" row={row} column={{ field: "error" }} />
          </Wrapper>,
        );
        screen.getByText("Sent combined: yesterday, 5:00 PM");
      } finally {
        setSystemTime();
      }
    });

    test("a combined email without a known time still reads as a whole sentence", () => {
      render(
        <Wrapper>
          <DeliveryErrorCell
            value="collected_into"
            row={{ status: "skipped", error: "collected_into" }}
            column={{ field: "error" }}
          />
        </Wrapper>,
      );
      screen.getByText("Sent in a combined email");
    });

    test("a combined email that never left gives its own reason instead of a sending time", () => {
      const reasons: ReadonlyArray<[Record<string, unknown>, string]> = [
        [{ status: "skipped", error: "held", createdAt: sentAt }, "Sending is on hold"],
        [{ status: "failed", error: "send_failed", createdAt: sentAt }, "Sending failed"],
        [{ status: "queued", error: null, createdAt: sentAt }, "Waiting for the combined email"],
      ];
      for (const [into, text] of reasons) {
        const view = render(
          <Wrapper>
            <DeliveryErrorCell
              value="collected_into"
              row={intoRow(into)}
              column={{ field: "error" }}
            />
          </Wrapper>,
        );
        screen.getByText(text);
        view.unmount();
      }
    });

    test("a combined email that bounced looks like a failure, not like skipped", () => {
      const view = statusOf(
        intoRow({ status: "failed", error: "undeliverable", createdAt: sentAt }),
      );
      const badge = screen.getByText("Undeliverable");
      expect(badge.closest("[data-testid='delivery-status-cell']")?.className).toContain(
        "status-bad",
      );
      view.unmount();
      statusOf(intoRow({ status: "sent", error: null, confirmed: null, createdAt: sentAt }));
      expect(screen.queryByText("Not sent")).toBeNull();
      screen.getByText("Sent");
    });

    test("a combined email the provider confirmed shows Delivered, one that bounced after sending Undeliverable", () => {
      const delivered = statusOf(
        intoRow({ status: "sent", error: null, confirmed: true, createdAt: sentAt }),
      );
      screen.getByText("Delivered");
      delivered.unmount();
      statusOf(intoRow({ status: "failed", error: null, confirmed: true, createdAt: sentAt }));
      screen.getByText("Undeliverable");
    });
  });
});
