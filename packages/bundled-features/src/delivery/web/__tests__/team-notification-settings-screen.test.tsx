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
  options: {
    recommended?: readonly string[];
    memberCount?: number;
    beforeRead?: () => Promise<void>;
    view?: Partial<TeamNotificationSettingsResult>;
  } = {},
) {
  const { recommended, memberCount = 8, beforeRead = async () => {}, view = {} } = options;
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
    const { category: written, mode, locked } = payload;
    const policy = mode === null ? null : savedBy(mode, locked);
    current = {
      ...current,
      categories: current.categories.map((entry) =>
        entry.category !== written ? entry : { ...entry, policy },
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
              {...(recommended !== undefined && { recommendedTeamCategories: recommended })}
            />
          </ToastProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return { writes, user: userEvent.setup() };
}

async function mountDigest(
  overrides: Partial<TeamSettingsCategory> = {},
  options: Parameters<typeof mount>[1] = {},
) {
  const mounted = mount([category("digest", overrides)], options);
  await screen.findByText("Weekly summary");
  return mounted;
}

// Every read after `hold()` stays pending until `finishRead()`.
async function mountDigestWithHeldReads() {
  let release: () => void = () => {};
  let held: Promise<void> = Promise.resolve();
  const mounted = await mountDigest({}, { beforeRead: () => held });
  const hold = () => {
    held = new Promise((resolve) => {
      release = resolve;
    });
  };
  return { ...mounted, hold, finishRead: () => release() };
}

const savedBy = (mode: DeliveryMode, locked: boolean): TeamSettingsCategory["policy"] => ({
  mode,
  locked,
  setBy: { kind: "person", displayName: "Thomas Berger" },
});
const removedBy = (mode: DeliveryMode, locked: boolean): TeamSettingsCategory["policy"] => ({
  mode,
  locked,
  setBy: { kind: "removed" },
});

const digestWrite = (mode: DeliveryMode | null, locked: boolean, role = "") => ({
  category: "digest",
  channel: "email",
  mode,
  locked,
  role,
});

type User = ReturnType<typeof userEvent.setup>;

async function pickEmail(user: User, mode: DeliveryMode) {
  await user.click(screen.getByTestId("combobox-team-digest-email"));
  await user.click(await screen.findByTestId(`combobox-team-digest-email-option-${mode}`));
}

async function findUndo(): Promise<HTMLElement> {
  const [undo] = await screen.findAllByRole("button", { name: "Undo" });
  return undo as HTMLElement;
}

const lockSwitch = () =>
  screen.getByRole("switch", { name: "Weekly summary: Everyone may change it" });
const recommendationButton = () => screen.queryByRole("button", { name: "Apply recommendation" });

describe("TeamNotificationSettingsScreen", () => {
  test("recommends mail for unread deadlines while nothing is set, one click fixes it", async () => {
    const { writes, user } = mount([category("deadline")], { recommended: ["deadline"] });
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

  test("shows the catalog default; a default above Never gets no recommendation", async () => {
    mount(
      [
        category("deadline", { defaultMode: "when-unread" }),
        category("digest", { defaultMode: "never" }),
      ],
      { recommended: ["deadline", "digest"] },
    );
    await screen.findByText(/Berger Property/);
    expect(screen.getAllByText("Only if unread").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Right now “Unread deadlines”/)).toBeNull();
    screen.getByText("Right now “Weekly summary” does not arrive by email on its own");
  });

  test("no recommendation for categories the app did not name, or once a default exists", async () => {
    mount([category("deadline", { policy: savedBy("when-unread", true) }), category("digest")], {
      recommended: ["deadline"],
    });
    await screen.findByText("Unread deadlines");
    expect(recommendationButton()).toBeNull();
  });

  test("without the option there is never a recommendation", async () => {
    mount([category("deadline")]);
    await screen.findByText("Unread deadlines");
    expect(recommendationButton()).toBeNull();
  });

  test("changing the mail choice keeps the lock; the switch flips only the lock", async () => {
    const { writes, user } = await mountDigest({ policy: savedBy("when-unread", false) });
    await pickEmail(user, "immediate");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual(digestWrite("immediate", false));

    await user.click(lockSwitch());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toEqual(digestWrite("immediate", true));
  });

  test("a switch category on the own page is a switch here, writes immediate or never", async () => {
    const { writes, user } = await mountDigest({
      plainSwitch: true,
      whenUnreadPossible: false,
      policy: removedBy("collected", true),
    });
    expect(screen.queryByTestId("combobox-team-digest-email")).toBeNull();
    const toggle = screen.getByRole("switch", { name: "Weekly summary: Email" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    screen.getByText(/Whoever chose “On” keeps it\./);

    await user.click(toggle);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual(digestWrite("never", true));
    // Radix also announces a toast in a hidden status region for about a second, so the text
    // exists twice in that window; only the visible toast counts here.
    await screen.findByText(/as “Off”, and nobody can choose less/, {
      ignore: "script, style, [role=status]",
    });

    // The server refuses "collected" for a plain switch, so undo writes the "On" it can store.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toMatchObject({ mode: "immediate", locked: true });

    await user.click(lockSwitch());
    await waitFor(() => expect(writes).toHaveLength(3));
    expect(writes[2]?.payload).toMatchObject({ mode: "immediate", locked: false });
  });

  test("a switch row writes an older stored value back as On when only the lock changes", async () => {
    const { writes, user } = await mountDigest({
      plainSwitch: true,
      policy: removedBy("collected", false),
      deviating: { total: 1, people: [person(0)] },
    });
    screen.getByText(/Person 0 “Off”/);
    await user.click(lockSwitch());
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toMatchObject({ mode: "immediate", locked: true });
  });

  test("a category with a choice of four stays a list and says Immediately", async () => {
    mount([category("digest", { policy: removedBy("immediate", true) })]);
    await screen.findByTestId("combobox-team-digest-email");
    screen.getByText(/Whoever chose “Immediately” keeps it\./);
  });

  test("a row stays locked until it shows the saved value (quick second click)", async () => {
    const { writes, user, hold, finishRead } = await mountDigestWithHeldReads();
    hold();
    await pickEmail(user, "immediate");
    await waitFor(() => expect(writes).toHaveLength(1));
    await user.click(lockSwitch());
    expect(writes).toHaveLength(1);
    finishRead();
    await waitFor(() => expect(lockSwitch().hasAttribute("disabled")).toBe(false));
    await user.click(lockSwitch());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toMatchObject({ mode: "immediate", locked: true });
  });

  test("a saved default can be taken back, also when there was none before", async () => {
    const { writes, user } = await mountDigest();
    await pickEmail(user, "immediate");
    await waitFor(() => expect(writes).toHaveLength(1));
    await user.click(await findUndo());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toEqual(digestWrite(null, false));
    await screen.findAllByText("Undone");
  });

  test("a row stays locked while it is taken back, so a click cannot restore the value", async () => {
    const { writes, user, hold, finishRead } = await mountDigestWithHeldReads();
    await pickEmail(user, "immediate");
    const undo = await findUndo();
    hold();
    await user.click(undo);
    await waitFor(() => expect(writes).toHaveLength(2));
    await user.click(lockSwitch());
    expect(writes).toHaveLength(2);
    finishRead();
    await waitFor(() => expect(lockSwitch().hasAttribute("disabled")).toBe(false));
  });

  test("taking back restores the former default together with its lock", async () => {
    const { writes, user } = await mountDigest({ policy: savedBy("when-unread", true) });
    await pickEmail(user, "immediate");
    await waitFor(() => expect(writes).toHaveLength(1));
    await user.click(await findUndo());
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]?.payload).toEqual(digestWrite("when-unread", true));
  });

  test("under a fixed default the count says they chose more, not just something else", async () => {
    mount([
      category("action", {
        policy: removedBy("when-unread", true),
        deviating: { total: 2, people: [person(0), person(1)] },
      }),
    ]);
    await screen.findByText("2 of 8 have chosen more: Person 0 “Never” and Person 1 “Never”");
    expect(screen.queryByRole("button", { name: /have chosen more/ })).toBeNull();
  });

  test("one person who changed it is named at once, without a button", async () => {
    mount([category("digest", { deviating: { total: 1, people: [person(0)] } })], {
      memberCount: 2,
    });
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
    const people = Array.from({ length: 100 }, (_, index) => person(index));
    const { user } = mount([category("digest", { deviating: { total: 105, people } })], {
      memberCount: 120,
    });
    const toggle = await screen.findByRole("button", {
      name: "105 of 120 have changed it themselves",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Person 0 “Never”/).textContent).toContain("and 5 more");
  });

  test("a role under a default fixed for all shows what applies, offers to drop it", async () => {
    const { writes, user } = await mountDigest(
      { lockedForAll: true, effectiveMode: "immediate", policy: savedBy("never", false) },
      {
        memberCount: 3,
        view: {
          role: "Intern",
          roles: [
            { role: "Intern", count: 3, hasOwnDefault: true },
            { role: "Manager", count: 1, hasOwnDefault: false },
          ],
        },
      },
    );
    expect(screen.getByTestId("combobox-team-digest-email").textContent).toContain("Immediately");
    await user.click(screen.getByRole("button", { name: "Same as for everyone" }));
    expect(writes[0]?.payload).toEqual(digestWrite(null, false, "Intern"));
  });

  test("the role choice stays with one role that has its own default", async () => {
    await mountDigest(
      { policy: savedBy("never", false) },
      { memberCount: 3, view: { roles: [{ role: "Intern", count: 3, hasOwnDefault: true }] } },
    );
    expect(screen.queryByTestId("combobox-team-role")).not.toBeNull();
  });

  test("one role without its own default gets no role choice", async () => {
    await mountDigest(
      {},
      { memberCount: 3, view: { roles: [{ role: "Intern", count: 3, hasOwnDefault: false }] } },
    );
    expect(screen.queryByTestId("combobox-team-role")).toBeNull();
  });

  test("a role nobody holds can only be taken back: no undo, mode and lock stay off", async () => {
    const { writes, user } = await mountDigest(
      { policy: savedBy("never", false) },
      {
        memberCount: 0,
        view: { role: "Intern", roles: [{ role: "Intern", count: 0, hasOwnDefault: true }] },
      },
    );
    expect(screen.getByTestId("combobox-team-digest-email")).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Same as for everyone" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  describe("together in one email", () => {
    // 11:00 in Berlin: the next send at 15:00 is today.
    beforeEach(() => setSystemTime(new Date("2026-12-18T10:00:00Z")));
    afterEach(() => setSystemTime());

    test("the team lead can choose it, and the page names the same times for everyone", async () => {
      const { writes, user } = await mountDigest({ collectedPossible: true });
      expect(screen.getByText(/is the same for everyone in the team/).textContent).toMatch(
        /^“Together in one email” is the same for everyone in the team: the email arrives at 9:00\sAM and 3:00\sPM\. In the app every notification still shows up right away\. With this choice, only notifications marked as urgent still arrive by email right away\. With “Never” no email arrives at all\.$/,
      );
      expect(screen.getByText(/^Next combined email: /).textContent).toMatch(
        /^Next combined email: today, 3:00\sPM$/,
      );
      await pickEmail(user, "collected");
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]?.payload).toEqual(digestWrite("collected", false));
    });

    test("without a collectable category there is no choice and no explanation", async () => {
      const { user } = await mountDigest();
      expect(screen.queryByText(/Together in one email/)).toBeNull();
      expect(screen.queryByText(/Next combined email/)).toBeNull();
      await user.click(screen.getByTestId("combobox-team-digest-email"));
      await screen.findByTestId("combobox-team-digest-email-option-immediate");
      expect(screen.queryByTestId("combobox-team-digest-email-option-collected")).toBeNull();
    });
  });
});
