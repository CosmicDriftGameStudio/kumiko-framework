import { describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";
import { screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import type { HomeEntry } from "../home-groups.ts";
import type { HomeListTarget } from "../home-lists.ts";
import { absent, found, type Pull, RefreshHost, shows, textOf } from "./_dashboard-stage.tsx";
import {
  NETWORK_ERROR,
  networkAnswering,
  renderNative,
  SERVER_ERROR,
} from "./native-test-utils.tsx";

const { EntryGroup } = await import("../home-parts.tsx");
const { OfflineNoticeProvider } = await import("../dashboard-offline-notice.tsx");

const entryOf = (id: string, badge?: HomeEntry["badge"]): HomeEntry => ({
  qualifiedName: `ops:nav:${id}`,
  label: id,
  screen: `ops:screen:${id}`,
  icon: undefined,
  badge,
  home: false,
});
const inbox = entryOf("inbox", { query: "ops:query:unread", field: "count" });
const tickets = entryOf("tickets");
const ticketList: HomeListTarget = {
  entry: tickets,
  query: "ops:query:tickets",
  basePayload: {},
  searchable: false,
  columns: [],
  entityName: undefined,
  creates: [],
};

describe("pulling the start page menu down", () => {
  /** The menu with a badge and a list counter, both at 4. */
  async function openMenu() {
    const network = networkAnswering({ count: 4, rows: [], nextCursor: null, total: 4 });
    const pull: Pull = {};
    renderNative(
      <RefreshHost pull={pull}>
        <OfflineNoticeProvider>
          <EntryGroup
            group={{ title: undefined, entries: [inbox, tickets] }}
            targets={new Map([[tickets.qualifiedName, ticketList]])}
            onOpen={() => {}}
          />
        </OfflineNoticeProvider>
      </RefreshHost>,
      { nav: {}, translations: {}, dispatcher: network.dispatcher, retainedAnswers: 5 },
    );
    await shows("home-badge", "4");
    await shows("list-count-ops:nav:tickets", "4");
    network.asked.length = 0;
    return { network, pull: () => act(() => pull.current?.()) };
  }

  test("keeps the last counters without network and shows exactly one offline line", async () => {
    const { network, pull } = await openMenu();
    network.fail(NETWORK_ERROR);
    pull();
    await found("kumiko-screen-offline");
    expect(screen.getAllByTestId("kumiko-screen-offline")).toHaveLength(1);
    expect(textOf("home-badge")).toBe("4");
    expect(textOf("list-count-ops:nav:tickets")).toBe("4");
    expect([...new Set(network.asked)].sort()).toEqual(["ops:query:tickets", "ops:query:unread"]);
  });

  test("a server error still hides a counter", async () => {
    const { network, pull } = await openMenu();
    network.fail(SERVER_ERROR);
    pull();
    await waitFor(() => absent("home-badge"));
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
  });
});
