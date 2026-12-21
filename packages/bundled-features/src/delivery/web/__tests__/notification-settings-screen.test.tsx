import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  LocaleProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import { createMockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, ToastProvider } from "@cosmicdrift/kumiko-renderer/web";
import {
  type DeliveryMode,
  type NotificationSettingsResult,
  type PolicySetter,
  type PreferenceTenantResult,
  type RequestedMode,
  type SettingsCategory,
  strongerMode,
} from "@cosmicdrift/kumiko-types/notification-settings";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType } from "react";
import { DELIVERY_I18N } from "../../i18n.ts";
import { NotificationSettingsScreen } from "../notification-settings-screen.tsx";

// cmdk (the select popover) needs ResizeObserver, which the DOM test environment lacks.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const BERGER = { tenantId: "t1", tenantName: "Berger Property" };
const NORTH = { tenantId: "t2", tenantName: "North HOA" };
const THOMAS: PolicySetter = { kind: "person", displayName: "Thomas Berger" };

const bundle = translationsByLocaleFromKeys({
  ...DELIVERY_I18N,
  "cat.action.label": { en: "Action needed" },
  "cat.action.hint": { en: "Deadlines and tasks" },
  "cat.reminder.label": { en: "Reminders" },
  "cat.reminder.hint": { en: "Gentle nudges" },
  "cat.briefing.label": { en: "Daily briefing" },
  "cat.briefing.hint": { en: "One mail each morning" },
  "cat.tips.label": { en: "Tips and offers" },
  "cat.tips.hint": { en: "Now and then" },
  "cat.login.label": { en: "New sign-in" },
  "cat.login.hint": { en: "Protects your account" },
});

type CellSeed = {
  readonly own?: DeliveryMode | null;
  readonly effective: DeliveryMode;
  readonly teamDefault?: DeliveryMode | null;
  readonly locked?: boolean;
  readonly lockedBy?: PolicySetter | null;
  readonly lockedByYou?: boolean;
};

type Seeds = Readonly<Record<string, CellSeed>>;

// A tiny stand-in for the server: cells keyed "tenant|category|channel", locks refuse weaker values.
function fakeServer(options: {
  readonly tenants: readonly (typeof BERGER)[];
  readonly seeds: Seeds;
  readonly failWrites?: boolean;
  readonly withPush?: boolean;
  readonly appHasInbox?: boolean;
  readonly blockedTenantIds?: readonly string[];
  readonly beforeRead?: () => Promise<void>;
  readonly quietHours?: NotificationSettingsResult["quietHours"];
  /** Ids of the categories that may be collected into one email. */
  readonly collected?: readonly string[];
  /** Categories the person only receives in some workspaces; the others have no row for them. */
  readonly onlyCategories?: readonly string[];
  readonly categoryTenants?: Readonly<Record<string, readonly string[]>>;
}) {
  const cells = new Map<string, CellSeed>(Object.entries(options.seeds));
  const writes: { readonly type: string; readonly payload: Record<string, unknown> }[] = [];
  const cellOf = (tenantId: string, category: string, channel: string): CellSeed =>
    cells.get(`${tenantId}|${category}|${channel}`) ?? { effective: "immediate" };

  const category = (
    id: string,
    kind: SettingsCategory["kind"],
    channels: readonly string[],
    whenUnread: readonly string[],
  ): SettingsCategory => ({
    category: id,
    kind,
    labelKey: `cat.${id}.label`,
    hintKey: `cat.${id}.hint`,
    channels,
    whenUnreadChannels: whenUnread,
    collectedChannels: options.collected?.includes(id) === true ? ["email"] : [],
    rings: kind === "alarm",
    perTenant: options.tenants
      .filter((tenant) => options.categoryTenants?.[id]?.includes(tenant.tenantId) ?? true)
      .map((tenant) => ({
        tenantId: tenant.tenantId,
        emailBlocked: options.blockedTenantIds?.includes(tenant.tenantId) ?? false,
        channels: channels.map((channel) => {
          const cell = cellOf(tenant.tenantId, id, channel);
          return {
            channel,
            own: cell.own ?? null,
            hasOwnChoice: (cell.own ?? null) !== null,
            effective: cell.effective,
            teamDefault: cell.teamDefault ?? null,
            locked: cell.locked ?? false,
            lockedBy: cell.lockedBy ?? null,
            lockedByYou: cell.lockedByYou ?? false,
          };
        }),
      })),
  });

  // Like the server: only channels the app has.
  const instantChannels = [
    ...(options.appHasInbox === false ? [] : ["inApp"]),
    ...(options.withPush === false ? [] : ["push"]),
    "email",
  ];

  const query = (): NotificationSettingsResult => ({
    currentTenantId: BERGER.tenantId,
    tenants: options.tenants,
    categories: [
      category("action", "notice", instantChannels, ["email"]),
      category("reminder", "notice", instantChannels, ["email"]),
      category("briefing", "notice", ["email"], []),
      category("tips", "marketing", ["email"], []),
    ].filter((entry) => options.onlyCategories?.includes(entry.category) ?? true),
    ...(options.appHasInbox !== undefined && { appHasInbox: options.appHasInbox }),
    ...(options.quietHours !== undefined && {
      quietHours: options.quietHours,
      quietHoursTimeZone: "Asia/Tokyo",
    }),
    always: [{ category: "login", labelKey: "cat.login.label", hintKey: "cat.login.hint" }],
    collectedMail: {
      hours: [9, 15],
      lastAtByTenant: { t1: "2026-12-18T08:00:00Z" },
      nextAtByTenant: { t1: "2026-12-18T14:00:00Z", t2: "2026-12-19T08:00:00Z" },
      timeZoneByTenant: { t1: "Europe/Berlin", t2: "Europe/Berlin" },
    },
  });

  const write = (type: string, raw: unknown) => {
    const payload = raw as Record<string, unknown>;
    writes.push({ type, payload });
    if (type === "delivery:write:set-quiet-hours") {
      return { isSuccess: true as const, data: { enabled: payload["enabled"] } };
    }
    if (options.failWrites === true) {
      return {
        isSuccess: false as const,
        error: {
          code: "unprocessable",
          httpStatus: 422,
          i18nKey: "errors.unprocessable",
          message: "nope",
        },
      };
    }
    const id = String(payload["notificationType"]).replace("category:", "");
    const channel = String(payload["channel"]);
    const mode = payload["mode"] as RequestedMode;
    const allMemberships = payload["scope"] === "all-memberships";
    const requested = payload["tenantIds"];
    const targets = allMemberships
      ? options.tenants.filter((tenant) =>
          Array.isArray(requested) ? requested.includes(tenant.tenantId) : true,
        )
      : [BERGER];
    const results: PreferenceTenantResult[] = targets.map((tenant) => {
      const cell = cellOf(tenant.tenantId, id, channel);
      const key = `${tenant.tenantId}|${id}|${channel}`;
      if (mode === "default") {
        cells.set(key, { ...cell, own: null, effective: cell.teamDefault ?? "never" });
        return { ...tenant, status: "written" };
      }
      const floor = cell.locked === true ? cell.teamDefault : null;
      if (floor !== null && floor !== undefined && strongerMode(floor, mode) !== mode) {
        return {
          ...tenant,
          status: "locked",
          ...(cell.lockedBy ? { lockedBy: cell.lockedBy } : {}),
        };
      }
      cells.set(key, { ...cell, own: mode, effective: mode });
      return { ...tenant, status: "written" };
    });
    return {
      isSuccess: true as const,
      data: {
        notificationType: String(payload["notificationType"]),
        channel,
        enabled: mode !== "never",
        mode,
        ...(allMemberships && { results }),
      },
    };
  };

  return { query, write, writes, cells };
}

function mount(
  server: ReturnType<typeof fakeServer>,
  devicesSummary?: ComponentType,
  beforeRead: () => Promise<void> = async () => {},
): ReturnType<typeof userEvent.setup> {
  const dispatcher = createMockDispatcher({
    query: async () => {
      await beforeRead();
      return { isSuccess: true, data: server.query() };
    },
    write: server.write,
  });
  render(
    <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={[bundle]}>
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <ToastProvider>
            <NotificationSettingsScreen {...(devicesSummary !== undefined && { devicesSummary })} />
          </ToastProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return userEvent.setup();
}

const twoTenants = [BERGER, NORTH] as const;

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  id: string,
  value: string,
): Promise<void> {
  await user.click(await screen.findByTestId(`combobox-${id}`));
  await user.click(await screen.findByTestId(`combobox-${id}-option-${value}`));
}

describe("NotificationSettingsScreen", () => {
  test("switching quiet hours on saves the night window and the screen names the time zone", async () => {
    const server = fakeServer({ tenants: [BERGER], seeds: {}, quietHours: null });
    const user = mount(server);
    const section = await screen.findByTestId("delivery-quiet-hours");
    expect(section.textContent).toContain("Asia/Tokyo");
    await user.click(within(section).getByRole("switch"));
    await waitFor(() =>
      expect(server.writes).toEqual([
        {
          type: "delivery:write:set-quiet-hours",
          payload: { enabled: true, from: "22:00", to: "07:00" },
        },
      ]),
    );
  });

  test("shows each workspace's value when the two workspaces differ", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|email": { effective: "never" },
        "t2|action|email": { effective: "immediate" },
      },
    });
    mount(server);
    await screen.findByText("Action needed");
    const trigger = screen.getByTestId("combobox-notification-action-email");
    expect(trigger.textContent).toContain("Different");
    screen.getByText("Berger Property: Never");
    screen.getByText("North HOA: Immediately");
  });

  test("a switch with different values shows them per workspace too", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|push": { effective: "immediate" },
        "t2|action|push": { effective: "never" },
      },
    });
    mount(server);
    await screen.findByText("Action needed");
    screen.getByText("Berger Property: On");
    screen.getByText("North HOA: Off");
  });

  test("a fixed default names who set it, and a removed author stays nameless", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|email": {
          effective: "when-unread",
          teamDefault: "when-unread",
          locked: true,
          lockedBy: THOMAS,
        },
        "t2|action|email": {
          effective: "immediate",
          teamDefault: "immediate",
          locked: true,
          lockedBy: { kind: "removed" },
        },
      },
    });
    mount(server);
    await screen.findByText("Action needed");
    screen.getByText("Berger Property: Only if unread, set by Thomas Berger");
    screen.getByText("North HOA: Immediately, fixed for everyone");
  });

  test("a default the person fixed for the team says so and does not send them to themselves", async () => {
    mount(
      fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": {
            effective: "when-unread",
            teamDefault: "when-unread",
            locked: true,
            lockedBy: THOMAS,
            lockedByYou: true,
          },
        },
      }),
    );
    await screen.findByText("Action needed");
    screen.getByText(
      "You set this for the team. You can change it under the team's notification settings.",
    );
    expect(screen.queryByText(/Ask Thomas Berger/)).toBeNull();
  });

  test("an own choice equal to the fixed default says nothing about lifting it", async () => {
    mount(
      fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": {
            own: "when-unread",
            effective: "when-unread",
            teamDefault: "when-unread",
            locked: true,
            lockedBy: THOMAS,
          },
        },
      }),
    );
    await screen.findByText("Set by Thomas Berger. Ask Thomas Berger if you do not want this.");
    expect(screen.queryByText(/If this is lifted/)).toBeNull();
  });

  test("a default fixed at the strongest choice does not promise a stronger one", async () => {
    mount(
      fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": {
            effective: "immediate",
            teamDefault: "immediate",
            locked: true,
            lockedBy: THOMAS,
          },
        },
      }),
    );
    await screen.findByText(/^Set by Thomas Berger/);
    expect(screen.queryByText("You can choose more, but not less.")).toBeNull();
  });

  test("with one workspace a fixed default offers nothing below it and says what happens when lifted", async () => {
    const server = fakeServer({
      tenants: [BERGER],
      seeds: {
        "t1|action|email": {
          own: "never",
          effective: "when-unread",
          teamDefault: "when-unread",
          locked: true,
          lockedBy: THOMAS,
        },
      },
    });
    const user = mount(server);
    await screen.findByText("Set by Thomas Berger. Ask Thomas Berger if you do not want this.");
    screen.getByText("You can choose more, but not less.");
    screen.getByText("If this is lifted, your own choice “Never” applies again.");
    await user.click(screen.getByTestId("combobox-notification-action-email"));
    const never = await screen.findByTestId("combobox-notification-action-email-option-never");
    expect(never.getAttribute("aria-disabled")).toBe("true");
    expect(never.textContent).toContain("Locked because it is fixed.");
    const immediate = screen.getByTestId("combobox-notification-action-email-option-immediate");
    expect(immediate.getAttribute("aria-disabled")).not.toBe("true");
  });

  test("a fixed default without author and without own choice stays short", async () => {
    const server = fakeServer({
      tenants: [BERGER],
      seeds: {
        "t1|action|email": {
          effective: "when-unread",
          teamDefault: "when-unread",
          locked: true,
          lockedBy: { kind: "removed" },
        },
      },
    });
    mount(server);
    await screen.findByText(
      "Fixed for everyone. Ask someone with admin rights if you do not want this.",
    );
    expect(screen.queryByText(/If this is lifted/)).toBeNull();
    expect(screen.queryByText(/Thomas/)).toBeNull();
  });

  test("saving for both workspaces confirms by name and Undo restores each workspace's old value", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|email": { teamDefault: "when-unread", effective: "when-unread" },
        "t2|action|email": { own: "never", effective: "never" },
      },
    });
    const user = mount(server);
    await screen.findByText("Action needed");
    await pick(user, "notification-action-email", "immediate");
    await screen.findByText("Saved for both workspaces");
    expect(server.writes[0]?.payload).toMatchObject({
      notificationType: "category:action",
      channel: "email",
      mode: "immediate",
      scope: "all-memberships",
    });
    expect(server.writes[0]?.payload["tenantIds"]).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText("Undone");
    const undo = server.writes.slice(1);
    expect(undo).toHaveLength(2);
    expect(undo.map((call) => [call.payload["mode"], call.payload["tenantIds"]])).toEqual([
      ["default", ["t1"]],
      ["never", ["t2"]],
    ]);
    expect(server.cells.get("t1|action|email")?.effective).toBe("when-unread");
    expect(server.cells.get("t2|action|email")?.effective).toBe("never");
  });

  test("a mail-only category with a fixed default above Never is locked and names who set it", async () => {
    const server = fakeServer({
      tenants: [BERGER],
      seeds: {
        "t1|briefing|email": {
          effective: "immediate",
          teamDefault: "immediate",
          locked: true,
          lockedBy: THOMAS,
        },
      },
    });
    mount(server);
    await screen.findByText("Action needed");
    const toggle = screen
      .getAllByRole("switch")
      .find((node) => node.id === "notification-briefing-email");
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    expect(toggle?.hasAttribute("disabled")).toBe(true);
    screen.getByText(/Thomas Berger/);
  });

  test("a cell stays locked while it is taken back, so a click cannot be overwritten by the restore", async () => {
    const server = fakeServer({
      tenants: [BERGER],
      seeds: { "t1|action|email": { effective: "when-unread" } },
    });
    let finishRead: () => void = () => {};
    let held: Promise<void> = Promise.resolve();
    const user = mount(server, undefined, () => held);
    await screen.findByText("Action needed");
    await pick(user, "notification-action-email", "immediate");
    await screen.findByText("Saved");
    held = new Promise((resolve) => {
      finishRead = resolve;
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    const trigger = screen.getByTestId("combobox-notification-action-email");
    expect(trigger.hasAttribute("disabled")).toBe(true);
    finishRead();
    await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false));
  });

  test("Undo does not claim success when the server refuses it, and names the workspace", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|email": { effective: "when-unread" },
        "t2|action|email": { own: "when-unread", effective: "when-unread" },
      },
    });
    const user = mount(server);
    await screen.findByText("Action needed");
    await pick(user, "notification-action-email", "immediate");
    await screen.findByText("Saved for both workspaces");
    server.cells.set("t2|action|email", {
      effective: "immediate",
      teamDefault: "immediate",
      locked: true,
      lockedBy: THOMAS,
    });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findAllByText("Could not undo");
    expect(screen.queryAllByText("Undone")).toHaveLength(0);
    expect(screen.getAllByText(/North HOA: fixed by the team, not changed/).length).toBeGreaterThan(
      0,
    );
  });

  test("Undo restores what was in force, not an own choice that sat below a fixed default", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|email": {
          own: "never",
          effective: "when-unread",
          teamDefault: "when-unread",
          locked: true,
          lockedBy: THOMAS,
        },
        "t2|action|email": { effective: "never" },
      },
    });
    const user = mount(server);
    await screen.findByText("Action needed");
    await pick(user, "notification-action-email", "immediate");
    await screen.findByText("Saved for both workspaces");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findAllByText("Undone");
    const undo = server.writes.slice(1);
    expect(undo.map((call) => [call.payload["mode"], call.payload["tenantIds"]])).toEqual([
      ["when-unread", ["t1"]],
      ["default", ["t2"]],
    ]);
  });

  test("choosing one workspace names it, leaves the other alone and writes only for it", async () => {
    const server = fakeServer({ tenants: twoTenants, seeds: {} });
    const user = mount(server);
    await screen.findByText("Action needed");
    await pick(user, "notification-scope", "t2");
    screen.getByText("Your settings at North HOA");
    screen.getByText("Berger Property keeps its own setting.");
    await pick(user, "notification-action-email", "never");
    await screen.findByText("Saved, only for North HOA");
    expect(server.writes[0]?.payload).toMatchObject({
      scope: "all-memberships",
      tenantIds: ["t2"],
      mode: "never",
    });
    expect(server.cells.get("t1|action|email")).toBeUndefined();
  });

  test("a category received in only one of two workspaces is written only there and hidden for the other", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {},
      categoryTenants: { reminder: ["t1"] },
    });
    const user = mount(server);
    await screen.findByText("Reminders");
    await pick(user, "notification-reminder-email", "never");
    await screen.findByText("Saved, only for Berger Property");
    expect(server.writes[0]?.payload).toMatchObject({ tenantIds: ["t1"], mode: "never" });

    await pick(user, "notification-scope", "t2");
    await screen.findByText("Your settings at North HOA");
    expect(screen.queryByText("Reminders")).toBeNull();
    screen.getByText("Action needed");
  });

  test("with no category at all a calm sentence stands instead of an empty page and the intro", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {}, onlyCategories: [] }));
    await screen.findByText("There is nothing for you to set here right now.");
    expect(screen.queryByText(/Here you decide/)).toBeNull();
    screen.getByText("New sign-in");
  });

  test("when only the chosen workspace has no row the sentence stands there, the other still lists its rows", async () => {
    const onlyBerger = { action: ["t1"], reminder: ["t1"], briefing: ["t1"] };
    const user = mount(
      fakeServer({
        tenants: twoTenants,
        seeds: {},
        categoryTenants: onlyBerger,
        onlyCategories: ["action", "reminder", "briefing"],
      }),
    );
    await screen.findByText("Action needed");
    expect(screen.queryByText("There is nothing for you to set here right now.")).toBeNull();
    await pick(user, "notification-scope", "t2");
    await screen.findByText("There is nothing for you to set here right now.");
    expect(screen.queryByText("Action needed")).toBeNull();
    screen.getByText(/Here you decide/);
  });

  test("a partly refused save names the workspace and does not claim success for everyone", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t2|action|email": {
          effective: "when-unread",
          teamDefault: "when-unread",
          locked: true,
          lockedBy: THOMAS,
        },
      },
    });
    const user = mount(server);
    await screen.findByText("Action needed");
    await pick(user, "notification-action-email", "never");
    await screen.findByText("Not saved everywhere");
    expect(screen.getAllByText(/Saved for Berger Property\./).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/North HOA: fixed by the team, not changed\./).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Saved for both workspaces")).toBeNull();
  });

  test("a failed save keeps the old value and says so", async () => {
    const server = fakeServer({
      tenants: twoTenants,
      seeds: {
        "t1|action|email": { effective: "when-unread" },
        "t2|action|email": { effective: "when-unread" },
      },
      failWrites: true,
    });
    const user = mount(server);
    await screen.findByText("Action needed");
    await pick(user, "notification-action-email", "never");
    await screen.findByText("Could not save");
    const trigger = screen.getByTestId("combobox-notification-action-email");
    expect(trigger.textContent).toContain("Only if unread");
    expect(trigger.textContent).not.toContain("Never");
  });

  test("with one workspace there is no scope card and the write stays in the current workspace", async () => {
    const server = fakeServer({ tenants: [BERGER], seeds: {} });
    const user = mount(server);
    await screen.findByText("Action needed");
    expect(screen.queryByText("Applies to")).toBeNull();
    await user.click(screen.getByRole("switch", { name: "Action needed: Phone, tablet" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]?.payload).toMatchObject({
      channel: "push",
      mode: "never",
      scope: "current",
    });
  });

  test("the phone column and its hint about Never follow what the category offers", async () => {
    const withPush = fakeServer({
      tenants: [BERGER],
      seeds: { "t1|action|push": { effective: "never" } },
    });
    const user = mount(withPush);
    await screen.findByText("Action needed");
    await user.click(screen.getByTestId("combobox-notification-action-email"));
    await screen.findByText(
      "No email. Phone and tablet are off too: you only see this when you check the app.",
    );
  });

  test("without any phone channel there is no phone column and Never says app only", async () => {
    const server = fakeServer({ tenants: [BERGER], seeds: {}, withPush: false });
    const user = mount(server);
    await screen.findByText("Action needed");
    expect(screen.queryByText("Phone, tablet")).toBeNull();
    await user.click(screen.getByTestId("combobox-notification-action-email"));
    await screen.findByText("No email. You only see this in the app.");
  });

  test("marketing is account-wide and says so", async () => {
    const server = fakeServer({ tenants: twoTenants, seeds: {} });
    const user = mount(server);
    await screen.findByText("Tips and offers");
    screen.getByText(/Applies to your whole account\./);
    await pick(user, "notification-scope", "t2");
    await user.click(screen.getByRole("switch", { name: "Tips and offers: Email" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]?.payload["tenantIds"]).toBeUndefined();
    expect(server.writes[0]?.payload["scope"]).toBe("all-memberships");
  });

  test("always-on mails are listed without a control", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {} }));
    const card = (await screen.findByText("Always arrives by email")).closest("div");
    expect(card).not.toBeNull();
    screen.getByText("New sign-in");
    expect(screen.queryByRole("switch", { name: /New sign-in/ })).toBeNull();
  });

  test("the intro points at the icon, never at a bell", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {} }));
    await screen.findByRole("img", { name: "Notifications list" });
    expect(document.body.textContent?.toLowerCase()).not.toContain("bell");
  });

  test("without a notifications list the intro names no icon, with a phone it still names the phone", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {}, appHasInbox: false }));
    await screen.findByText(
      "Here you decide, just for yourself, what comes to your phone or by email.",
    );
    expect(screen.queryByRole("img", { name: "Notifications list" })).toBeNull();
  });

  test("with a notifications list but no phone the intro names only email", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {}, withPush: false }));
    await screen.findByText(
      /Here you decide, just for yourself, what additionally comes by email\./,
    );
    expect(document.body.textContent).not.toContain("phone");
  });

  test("without list and phone the intro names only email and the Never hint promises no app", async () => {
    const user = mount(
      fakeServer({
        tenants: [BERGER],
        seeds: {},
        appHasInbox: false,
        withPush: false,
        collected: ["action"],
      }),
    );
    await screen.findByText("Here you decide, just for yourself, what comes by email.");
    await user.click(await screen.findByTestId("combobox-notification-action-email"));
    await screen.findByText("No email. You will not get this at all.");
    expect(screen.queryByText(/only see this in the app/)).toBeNull();
  });

  test("beside the own choice stands what the team has set, for a switch as On or Off", async () => {
    mount(
      fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": { own: "never", effective: "never", teamDefault: "when-unread" },
          "t1|action|push": { own: "never", effective: "never", teamDefault: "immediate" },
          "t1|reminder|email": {
            own: "immediate",
            effective: "immediate",
            teamDefault: "immediate",
          },
        },
      }),
    );
    await screen.findByText("In the team: Only if unread");
    screen.getByText("In the team: On");
    expect(screen.getAllByText(/^In the team:/)).toHaveLength(2);
  });

  test("no team note under a fixed default or without an own choice", async () => {
    mount(
      fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": {
            own: "immediate",
            effective: "immediate",
            teamDefault: "when-unread",
            locked: true,
            lockedBy: THOMAS,
          },
          "t1|reminder|email": { effective: "when-unread", teamDefault: "when-unread" },
        },
      }),
    );
    await screen.findByText("Action needed");
    expect(screen.queryByText(/^In the team:/)).toBeNull();
  });

  test("a blocked own address shows a notice, only for the chosen workspace", async () => {
    mount(fakeServer({ tenants: twoTenants, seeds: {}, blockedTenantIds: ["t2"] }));
    await screen.findByText("Action needed");
    screen.getByText(
      "Emails to your address come back (North HOA). Check the address in your account.",
    );
  });

  test("a blocked own address in the one chosen workspace keeps the short notice", async () => {
    mount(fakeServer({ tenants: [NORTH], seeds: {}, blockedTenantIds: ["t2"] }));
    await screen.findByText("Action needed");
    screen.getByText("Emails to your address come back. Check the address in your account.");
  });

  test("a reachable own address shows no notice", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {} }));
    await screen.findByText("Action needed");
    expect(screen.queryByText(/Emails to your address come back/)).toBeNull();
  });

  test("the devices card appears only with a devicesSummary", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {} }));
    await screen.findByText("Action needed");
    expect(screen.queryByText("Two devices")).toBeNull();
  });

  test("the devices card shows the given summary", async () => {
    mount(fakeServer({ tenants: [BERGER], seeds: {} }), () => <p>Two devices</p>);
    await screen.findByText("Action needed");
    within(document.body).getByText("Two devices");
    expect(screen.queryByText("Your phones and tablets")).toBeNull();
  });

  test("a switch can be flipped with the keyboard", async () => {
    const server = fakeServer({ tenants: [BERGER], seeds: {} });
    const user = mount(server);
    const phone = await screen.findByRole("switch", { name: "Action needed: Phone, tablet" });
    phone.focus();
    await user.keyboard(" ");
    await waitFor(() => expect(server.writes).toHaveLength(1));
    expect(server.writes[0]?.payload["mode"]).toBe("never");
  });
  describe("together in one email", () => {
    const ACTION_EMAIL = "combobox-notification-action-email";

    // 11:00 in Berlin: the next send at 15:00 is today, the one at 09:00 the next morning is tomorrow.
    beforeEach(() => setSystemTime(new Date("2026-12-18T10:00:00Z")));
    afterEach(() => setSystemTime());

    test("the choice appears only for categories that may be collected, and names the times and what stays urgent", async () => {
      const server = fakeServer({ tenants: [BERGER], seeds: {}, collected: ["action"] });
      const user = mount(server);
      await user.click(await screen.findByTestId(ACTION_EMAIL));
      const option = await screen.findByTestId(`${ACTION_EMAIL}-option-collected`);
      expect(option.textContent).toContain("Together in one email");
      expect(option.textContent).toMatch(
        /Everything new arrives together in one email, at 9:00\sAM and 3:00\sPM\. Anything that cannot wait still arrives right away\./,
      );
      await user.keyboard("{Escape}");
      await user.click(screen.getByTestId("combobox-notification-reminder-email"));
      await screen.findByTestId("combobox-notification-reminder-email-option-immediate");
      expect(
        screen.queryByTestId("combobox-notification-reminder-email-option-collected"),
      ).toBeNull();
    });

    test("choosing it writes collected, and Immediately is one click back in the same choice", async () => {
      const server = fakeServer({ tenants: [BERGER], seeds: {}, collected: ["action"] });
      const user = mount(server);
      await pick(user, "notification-action-email", "collected");
      await waitFor(() => expect(server.writes).toHaveLength(1));
      expect(server.writes[0]?.payload["mode"]).toBe("collected");
      await pick(user, "notification-action-email", "immediate");
      await waitFor(() => expect(server.writes).toHaveLength(2));
      expect(server.writes[1]?.payload["mode"]).toBe("immediate");
    });

    test("the next collected email shows once on the page, only while a category is collected", async () => {
      const none = fakeServer({ tenants: [BERGER], seeds: {}, collected: ["action", "reminder"] });
      mount(none);
      await screen.findByText("Action needed");
      expect(screen.queryByText(/Next combined email/)).toBeNull();
      expect(screen.queryByText(/Last combined email/)).toBeNull();
      cleanup();

      const both = fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": { effective: "collected" },
          "t1|reminder|email": { effective: "collected" },
        },
        collected: ["action", "reminder"],
      });
      mount(both);
      await screen.findByText("Action needed");
      expect(await screen.findAllByText(/^Next combined email: today, 3:00\sPM$/)).toHaveLength(1);
      expect(await screen.findAllByText(/^Last combined email: today, 9:00\sAM$/)).toHaveLength(1);
    });

    test("the sentence with the times stands at the field once collected is chosen, and not before", async () => {
      const chosen = fakeServer({
        tenants: [BERGER],
        seeds: { "t1|action|email": { effective: "collected" } },
        collected: ["action"],
      });
      mount(chosen);
      const sentence = await screen.findByText(
        /Everything new about this arrives together in one email/,
      );
      expect(sentence.textContent).toMatch(
        /^Everything new about this arrives together in one email, at 9:00\sAM and 3:00\sPM\. With nothing new, no email is sent\. What you have read by then is left out\. Notifications marked as urgent still arrive right away\.$/,
      );
      cleanup();

      const notChosen = fakeServer({ tenants: [BERGER], seeds: {}, collected: ["action"] });
      mount(notChosen);
      await screen.findByText("Action needed");
      expect(screen.queryByText(/Everything new about this arrives together/)).toBeNull();
    });

    test("with several workspaces in view the earliest next email is named", async () => {
      const server = fakeServer({
        tenants: twoTenants,
        seeds: {
          "t1|action|email": { effective: "collected" },
          "t2|action|email": { effective: "collected" },
        },
        collected: ["action"],
      });
      const user = mount(server);
      await screen.findByText(/^Next combined email: today, 3:00\sPM$/);
      await pick(user, "notification-scope", "t2");
      await screen.findByText(/^Next combined email: tomorrow, 9:00\sAM$/);
    });

    test("a team default of collected locks Never and keeps the choice above it open", async () => {
      const server = fakeServer({
        tenants: [BERGER],
        seeds: {
          "t1|action|email": {
            effective: "collected",
            teamDefault: "collected",
            locked: true,
            lockedBy: THOMAS,
          },
        },
        collected: ["action"],
      });
      const user = mount(server);
      await screen.findByText("You can choose more, but not less.");
      await user.click(screen.getByTestId(ACTION_EMAIL));
      const never = await screen.findByTestId(`${ACTION_EMAIL}-option-never`);
      expect(never.getAttribute("aria-disabled")).toBe("true");
      expect(never.textContent).toContain("Locked because it is fixed.");
      expect(
        screen.getByTestId(`${ACTION_EMAIL}-option-collected`).getAttribute("aria-disabled"),
      ).not.toBe("true");
      expect(
        screen.getByTestId(`${ACTION_EMAIL}-option-immediate`).getAttribute("aria-disabled"),
      ).not.toBe("true");
    });
  });
});
