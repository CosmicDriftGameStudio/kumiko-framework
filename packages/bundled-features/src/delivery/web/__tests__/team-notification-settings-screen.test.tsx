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
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DELIVERY_I18N } from "../../i18n.ts";
import type {
  TeamNotificationSettingsResult,
  TeamSettingsCategory,
  TeamSettingsPerson,
} from "../settings-types.ts";
import { TeamNotificationSettingsScreen } from "../team-notification-settings-screen.tsx";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const bundle = translationsByLocaleFromKeys({
  ...DELIVERY_I18N,
  "cat.deadline.label": { en: "Unread deadlines" },
  "cat.deadline.hint": { en: "Deadlines nobody opened" },
  "cat.digest.label": { en: "Weekly summary" },
  "cat.digest.hint": { en: "Once a week" },
});

function person(index: number): TeamSettingsPerson {
  return {
    userId: `u${index}`,
    displayName: `Person ${index}`,
    ownMode: "never",
    effectiveMode: "never",
  };
}

function category(id: string, overrides: Partial<TeamSettingsCategory> = {}): TeamSettingsCategory {
  return {
    category: id,
    kind: "notice",
    labelKey: `cat.${id}.label`,
    hintKey: `cat.${id}.hint`,
    whenUnreadPossible: true,
    collectedPossible: false,
    plainSwitch: false,
    defaultMode: "never",
    policy: null,
    lockedForAll: false,
    effectiveMode: "never",
    deviating: { total: 0, people: [] },
    ...overrides,
  };
}

type PolicyWrite = { category: string; mode: DeliveryMode | null; locked: boolean };

function isPolicyWrite(payload: unknown): payload is PolicyWrite {
  return (
    typeof payload === "object" && payload !== null && "category" in payload && "locked" in payload
  );
}

function mount(
  categories: readonly TeamSettingsCategory[],
  recommendedTeamCategories?: readonly string[],
  memberCount = 8,
  beforeRead: () => Promise<void> = async () => {},
  view: Partial<TeamNotificationSettingsResult> = {},
) {
  const writes: { readonly type: string; readonly payload: unknown }[] = [];
  let current: TeamNotificationSettingsResult = {
    tenantId: "t1",
    tenantName: "Berger Property",
    memberCount,
    role: "",
    roles: [],
    collectedMail: { hours: [9, 15], nextAt: "2026-12-18T14:00:00Z", timeZone: "Europe/Berlin" },
    categories,
    ...view,
  };
  // A saved default shows up in the next read, like on the server.
  const applyPolicy = (payload: unknown): void => {
    if (!isPolicyWrite(payload)) return;
    const written = payload;
    current = {
      ...current,
      categories: current.categories.map((entry) =>
        entry.category !== written.category
          ? entry
          : {
              ...entry,
              policy:
                written.mode === null
                  ? null
                  : {
                      mode: written.mode,
                      locked: written.locked,
                      setBy: { kind: "person", displayName: "Thomas Berger" },
                    },
            },
      ),
    };
  };
  const dispatcher = createMockDispatcher({
    query: async () => {
      await beforeRead();
      return { isSuccess: true, data: current };
    },
    write: (type, payload) => {
      writes.push({ type, payload });
      applyPolicy(payload);
      return { isSuccess: true, data: {} };
    },
  });
  render(
    <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={[bundle]}>
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <ToastProvider>
            <TeamNotificationSettingsScreen
              {...(recommendedTeamCategories !== undefined && { recommendedTeamCategories })}
            />
          </ToastProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return { writes, user: userEvent.setup() };
}

describe("TeamNotificationSettingsScreen", () => {
  test("recommends mail for unread deadlines only while nothing is set, and one click fixes it for everyone", async () => {
    const { writes, user } = mount([category("deadline")], ["deadline"]);
    await screen.findByText("Right now “Unread deadlines” does not arrive by email on its own");
    await user.click(screen.getByRole("button", { name: "Apply recommendation" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: "delivery:write:set-policy",
      payload: {
        category: "deadline",
        channel: "email",
        mode: "when-unread",
        locked: true,
        role: "",
      },
    });
    await waitFor(() =>
      expect(
        screen.getAllByText(/For all 8 members, “Unread deadlines” now arrives by email/).length,
      ).toBeGreaterThan(0),
    );
    await screen.findByText("“Unread deadlines” now arrives for everyone by email");
  });

  test("without a team default the catalog default is shown, and a default above Never gets no recommendation", async () => {
    mount(
      [
        category("deadline", { defaultMode: "when-unread" }),
        category("digest", { defaultMode: "never" }),
      ],
      ["deadline", "digest"],
    );
    await screen.findByText(/Berger Property/);
    expect(screen.getAllByText("Only if unread").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Right now “Unread deadlines”/)).toBeNull();
    screen.getByText("Right now “Weekly summary” does not arrive by email on its own");
  });

  test("no recommendation for categories the app did not name, or once a default exists", async () => {
    mount(
      [
        category("deadline", {
          policy: {
            mode: "when-unread",
            locked: true,
            setBy: { kind: "person", displayName: "Thomas Berger" },
          },
        }),
        category("digest"),
      ],
      ["deadline"],
    );
    await screen.findByText("Unread deadlines");
    expect(screen.queryByRole("button", { name: "Apply recommendation" })).toBeNull();
  });

  test("without the option there is never a recommendation", async () => {
    mount([category("deadline")]);
    await screen.findByText("Unread deadlines");
    expect(screen.queryByRole("button", { name: "Apply recommendation" })).toBeNull();
  });

  test("changing the mail choice keeps the lock; the switch flips only the lock", async () => {
    const { writes, user } = mount([
      category("digest", {
        policy: {
          mode: "when-unread",
          locked: false,
          setBy: { kind: "person", displayName: "Thomas Berger" },
        },
      }),
    ]);
    await screen.findByText("Weekly summary");
    await user.click(screen.getByTestId("combobox-team-digest-email"));
    await user.click(await screen.findByTestId("combobox-team-digest-email-option-immediate"));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual({
      category: "digest",
      channel: "email",
      mode: "immediate",
      locked: false,
      role: "",
    });

    await user.click(
      screen.getByRole("switch", { name: "Weekly summary: Everyone may change it" }),
    );
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toEqual({
      category: "digest",
      channel: "email",
      mode: "immediate",
      locked: true,
      role: "",
    });
  });

  test("a category that is a switch on the own page is a switch here, and writes immediate or never", async () => {
    const { writes, user } = mount([
      category("digest", {
        plainSwitch: true,
        whenUnreadPossible: false,
        policy: { mode: "collected", locked: true, setBy: { kind: "removed" } },
      }),
    ]);
    await screen.findByText("Weekly summary");
    expect(screen.queryByTestId("combobox-team-digest-email")).toBeNull();
    const toggle = screen.getByRole("switch", { name: "Weekly summary: Email" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    screen.getByText(/Whoever chose “On” keeps it\./);

    await user.click(toggle);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual({
      category: "digest",
      channel: "email",
      mode: "never",
      locked: true,
      role: "",
    });
    // Radix also announces a toast in a hidden status region for about a second, so the text
    // exists twice in that window; only the visible toast counts here.
    await screen.findByText(/as “Off”, and nobody can choose less/, {
      ignore: "script, style, [role=status]",
    });

    // The server refuses "collected" for a plain switch, so undo writes the same "On" it can store.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toMatchObject({ mode: "immediate", locked: true });

    await user.click(
      screen.getByRole("switch", { name: "Weekly summary: Everyone may change it" }),
    );
    await waitFor(() => expect(writes).toHaveLength(3));
    expect(writes[2]?.payload).toMatchObject({ mode: "immediate", locked: false });
  });

  test("on a switch row an older stored value is written back as On when only the lock changes", async () => {
    const { writes, user } = mount([
      category("digest", {
        plainSwitch: true,
        policy: { mode: "collected", locked: false, setBy: { kind: "removed" } },
        deviating: { total: 1, people: [person(0)] },
      }),
    ]);
    await screen.findByText("Weekly summary");
    screen.getByText(/Person 0 “Off”/);
    await user.click(
      screen.getByRole("switch", { name: "Weekly summary: Everyone may change it" }),
    );
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ mode: "immediate", locked: true });
  });

  test("a category with a choice of four stays a list and says Immediately", async () => {
    mount([
      category("digest", {
        policy: { mode: "immediate", locked: true, setBy: { kind: "removed" } },
      }),
    ]);
    await screen.findByTestId("combobox-team-digest-email");
    screen.getByText(/Whoever chose “Immediately” keeps it\./);
  });

  test("a row stays locked until it shows the saved value, so a quick second click cannot undo the first", async () => {
    let finishRead: () => void = () => {};
    let held: Promise<void> = Promise.resolve();
    const { writes, user } = mount([category("digest")], undefined, 8, () => held);
    await screen.findByText("Weekly summary");
    held = new Promise((resolve) => {
      finishRead = resolve;
    });
    await user.click(screen.getByTestId("combobox-team-digest-email"));
    await user.click(await screen.findByTestId("combobox-team-digest-email-option-immediate"));
    await waitFor(() => expect(writes).toHaveLength(1));
    const lock = () =>
      screen.getByRole("switch", { name: "Weekly summary: Everyone may change it" });
    await user.click(lock());
    expect(writes).toHaveLength(1);
    finishRead();
    await waitFor(() => expect(lock().hasAttribute("disabled")).toBe(false));
    await user.click(lock());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toMatchObject({ mode: "immediate", locked: true });
  });

  test("a saved default can be taken back, also when there was none before", async () => {
    const { writes, user } = mount([category("digest")]);
    await screen.findByText("Weekly summary");
    await user.click(screen.getByTestId("combobox-team-digest-email"));
    await user.click(await screen.findByTestId("combobox-team-digest-email-option-immediate"));
    await waitFor(() => expect(writes).toHaveLength(1));
    const [undo] = await screen.findAllByRole("button", { name: "Undo" });
    await user.click(undo as HTMLElement);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toEqual({
      category: "digest",
      channel: "email",
      mode: null,
      locked: false,
      role: "",
    });
    await screen.findAllByText("Undone");
  });

  test("a row stays locked while it is taken back, so a click cannot bring the taken-back value in again", async () => {
    let finishRead: () => void = () => {};
    let held: Promise<void> = Promise.resolve();
    const { writes, user } = mount([category("digest")], undefined, 8, () => held);
    await screen.findByText("Weekly summary");
    await user.click(screen.getByTestId("combobox-team-digest-email"));
    await user.click(await screen.findByTestId("combobox-team-digest-email-option-immediate"));
    const [undo] = await screen.findAllByRole("button", { name: "Undo" });
    held = new Promise((resolve) => {
      finishRead = resolve;
    });
    await user.click(undo as HTMLElement);
    await waitFor(() => expect(writes).toHaveLength(2));
    const lock = () =>
      screen.getByRole("switch", { name: "Weekly summary: Everyone may change it" });
    await user.click(lock());
    expect(writes).toHaveLength(2);
    finishRead();
    await waitFor(() => expect(lock().hasAttribute("disabled")).toBe(false));
  });

  test("taking back restores the former default together with its lock", async () => {
    const { writes, user } = mount([
      category("digest", {
        policy: {
          mode: "when-unread",
          locked: true,
          setBy: { kind: "person", displayName: "Thomas Berger" },
        },
      }),
    ]);
    await screen.findByText("Weekly summary");
    await user.click(screen.getByTestId("combobox-team-digest-email"));
    await user.click(await screen.findByTestId("combobox-team-digest-email-option-immediate"));
    await waitFor(() => expect(writes).toHaveLength(1));
    const [undo] = await screen.findAllByRole("button", { name: "Undo" });
    await user.click(undo as HTMLElement);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toEqual({
      category: "digest",
      channel: "email",
      mode: "when-unread",
      locked: true,
      role: "",
    });
  });

  test("under a fixed default the count says they chose more, not just something else", async () => {
    mount([
      category("action", {
        policy: { mode: "when-unread", locked: true, setBy: { kind: "removed" } },
        deviating: { total: 2, people: [person(0), person(1)] },
      }),
    ]);
    await screen.findByText("2 of 8 have chosen more: Person 0 “Never” and Person 1 “Never”");
    expect(screen.queryByRole("button", { name: /have chosen more/ })).toBeNull();
  });

  test("one person who changed it is named at once, without a button", async () => {
    mount([category("digest", { deviating: { total: 1, people: [person(0)] } })], undefined, 2);
    await screen.findByText("1 of 2 has changed it themselves: Person 0 “Never”");
    expect(screen.queryByRole("button", { name: /changed it themselves/ })).toBeNull();
  });

  test("three people still sit behind the button", async () => {
    mount([
      category("digest", { deviating: { total: 3, people: [person(0), person(1), person(2)] } }),
    ]);
    await screen.findByRole("button", { name: "3 of 8 have changed it themselves" });
    expect(screen.queryByText(/Person 0/)).toBeNull();
  });

  test("lists who chose themselves, with 'and N more' beyond the shown people", async () => {
    const { user } = mount(
      [
        category("digest", {
          deviating: {
            total: 105,
            people: Array.from({ length: 100 }, (_, index) => person(index)),
          },
        }),
      ],
      undefined,
      120,
    );
    const toggle = await screen.findByRole("button", {
      name: "105 of 120 have changed it themselves",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Person 0 “Never”/).textContent).toContain("and 5 more");
  });

  test("a role under a default fixed for all shows what really applies and still offers 'Same as for everyone'", async () => {
    const { writes, user } = mount(
      [
        category("digest", {
          lockedForAll: true,
          effectiveMode: "immediate",
          policy: {
            mode: "never",
            locked: false,
            setBy: { kind: "person", displayName: "Thomas Berger" },
          },
        }),
      ],
      undefined,
      3,
      async () => {},
      {
        role: "Intern",
        roles: [
          { role: "Intern", count: 3, hasOwnDefault: true },
          { role: "Manager", count: 1, hasOwnDefault: false },
        ],
      },
    );
    await screen.findByText("Weekly summary");
    expect(screen.getByTestId("combobox-team-digest-email").textContent).toContain("Immediately");
    await user.click(screen.getByRole("button", { name: "Same as for everyone" }));
    expect(writes[0]?.payload).toEqual({
      category: "digest",
      channel: "email",
      mode: null,
      locked: false,
      role: "Intern",
    });
  });

  test("the role choice stays with one role that has its own default, and is left out without one", async () => {
    const own = {
      mode: "never",
      locked: false,
      setBy: { kind: "person", displayName: "Thomas Berger" },
    } as const;
    mount([category("digest", { policy: own })], undefined, 3, async () => {}, {
      roles: [{ role: "Intern", count: 3, hasOwnDefault: true }],
    });
    await screen.findByText("Weekly summary");
    expect(screen.queryByTestId("combobox-team-role")).not.toBeNull();
  });

  test("one role without its own default gets no role choice", async () => {
    mount([category("digest")], undefined, 3, async () => {}, {
      roles: [{ role: "Intern", count: 3, hasOwnDefault: false }],
    });
    await screen.findByText("Weekly summary");
    expect(screen.queryByTestId("combobox-team-role")).toBeNull();
  });

  test("a role nobody holds can only be taken back: no undo, and mode and lock stay off", async () => {
    const own = {
      mode: "never",
      locked: false,
      setBy: { kind: "person", displayName: "Thomas Berger" },
    } as const;
    const { writes, user } = mount(
      [category("digest", { policy: own })],
      undefined,
      0,
      async () => {},
      {
        role: "Intern",
        roles: [{ role: "Intern", count: 0, hasOwnDefault: true }],
      },
    );
    await screen.findByText("Weekly summary");
    expect(screen.getByTestId("combobox-team-digest-email")).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Same as for everyone" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  describe("together in one email", () => {
    // 11:00 in Berlin: the next send at 15:00 is today.
    beforeEach(() => setSystemTime(new Date("2026-12-18T10:00:00Z")));
    afterEach(() => setSystemTime());

    test("the team lead can choose it where possible, and the page names the same times for everyone", async () => {
      const { writes, user } = mount([category("digest", { collectedPossible: true })]);
      await screen.findByText("Weekly summary");
      expect(screen.getByText(/is the same for everyone in the team/).textContent).toMatch(
        /^“Together in one email” is the same for everyone in the team: the email arrives at 9:00\sAM and 3:00\sPM\. In the app every notification still shows up right away\. With this choice, only notifications marked as urgent still arrive by email right away\. With “Never” no email arrives at all\.$/,
      );
      expect(screen.getByText(/^Next combined email: /).textContent).toMatch(
        /^Next combined email: today, 3:00\sPM$/,
      );
      await user.click(screen.getByTestId("combobox-team-digest-email"));
      await user.click(await screen.findByTestId("combobox-team-digest-email-option-collected"));
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]?.payload).toEqual({
        category: "digest",
        channel: "email",
        mode: "collected",
        locked: false,
        role: "",
      });
    });

    test("without a category that can be collected there is no choice and no explanation", async () => {
      const { user } = mount([category("digest")]);
      await screen.findByText("Weekly summary");
      expect(screen.queryByText(/Together in one email/)).toBeNull();
      expect(screen.queryByText(/Next combined email/)).toBeNull();
      await user.click(screen.getByTestId("combobox-team-digest-email"));
      await screen.findByTestId("combobox-team-digest-email-option-immediate");
      expect(screen.queryByTestId("combobox-team-digest-email-option-collected")).toBeNull();
    });
  });
});
