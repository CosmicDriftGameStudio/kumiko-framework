// Absent people and their substitutes: who enters, sees and ends an absence, and who gets the copy
// of a notification marked `substitute`, on which calendar days of the tenant.

import { beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import type { ConfigKeyHandle, ConfigKeyType, ConfigValue } from "@cosmicdrift/kumiko-types/config";
import type { Account } from "../../__tests__/account-stage.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import type { ChannelResult } from "../types.ts";
import {
  adminOf,
  categoryTexts,
  DEADLINE,
  deliverySuite,
  endAbsence,
  enterAbsence,
  LOGIN,
  leaveTenant,
  mailAddressOf,
  notice,
  REPORT,
} from "./delivery-stage.ts";

type Data = Readonly<Record<string, unknown>>;

const ADMINS_ONLY = "absence-probe:notify:admins-only";
const probe = defineFeature("absence-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations(categoryTexts({ "admin-deadlines": ["Admin deadlines", "For admins."] }));
  const forAdmins = { substitute: true, recipientRoles: ["TenantAdmin"] } as const;
  r.notification({ name: "admins-only", catalog: notice("admin-deadlines", 24, forAdmins) });
});

const mails: { to: string; title: string; data: Data | undefined }[] = [];
const mailChannel = defineFeature("absence-mail", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => mailAddressOf(userId),
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (to: string, { title, data }): Promise<ChannelResult> => {
      mails.push({ to, title, data });
      return { status: "sent" };
    },
  });
});

// Auckland is 13 hours ahead of UTC in December, so its calendar day differs from the UTC one.
const zone = { name: "Pacific/Auckland", fails: false };
async function zoneAccessor(qualifiedKey: string): Promise<string | number | boolean | undefined>;
async function zoneAccessor<T extends ConfigKeyType>(
  handle: ConfigKeyHandle<T>,
): Promise<ConfigValue<T> | undefined>;
async function zoneAccessor(key: string | ConfigKeyHandle): Promise<string | undefined> {
  if (key !== "tenant:config:timezone") return undefined;
  if (zone.fails) throw new Error("config store down");
  return zone.name;
}

const { stack, member, send } = deliverySuite({
  features: [localeDe(), probe],
  mailChannel,
  service: () => ({ defaultLocale: "en", tenantConfigFor: () => zoneAccessor }),
});

beforeEach(() => {
  zone.fails = false;
  setSystemTime(new Date("2026-12-20T12:00:00Z"));
});

/** Somebody of the tenant of `colleague`, or of a new one. */
const person = (displayName: string, colleague?: Account, roles = ["Member"]) =>
  member(undefined, { displayName, locale: "de", roles, tenantId: colleague?.tenantId });

async function annaAndBen() {
  const anna = await person("Anna Berger");
  return { anna, ben: await person("Ben Weber", anna) };
}

/** Anna is away for the rest of the year and Ben takes over. */
async function annaAway(name?: string) {
  const anna = await person(name ?? "Anna Berger");
  const ben = await person("Ben Weber", anna);
  await enterAbsence(stack, anna, ben, "2026-12-20", "2026-12-31");
  return { anna, ben };
}

describe("who gets a notification while somebody is away", () => {
  const OWN = "Frist läuft ab";
  const FOR_ANNA = "Vertretung für Anna Berger: Frist läuft ab";
  type Copy = readonly [
    name: string,
    type: string,
    change: (people: { anna: Account; ben: Account }) => unknown,
  ];

  /** Mails the notification; answers with everybody who got it and under which titles. */
  async function notify(type: string, to: readonly Account[], data: Data = {}) {
    mails.length = 0;
    const [first] = to;
    if (first === undefined) throw new Error("a notification needs a recipient");
    await send(first.tenantId, type, {
      to: to.map(({ id }) => id),
      data: { title: OWN, body: "Heute", ...data },
      immediate: true,
    });
    return Object.fromEntries(
      [...new Set(mails.map((mail) => mail.to))].map((address) => [
        address,
        mails.filter((mail) => mail.to === address).map((mail) => mail.title),
      ]),
    );
  }
  const got = (...rows: readonly (readonly [Account, string])[]) =>
    Object.fromEntries(rows.map(([{ id }, title]) => [mailAddressOf(id), [title]]));
  const dataFor = ({ id }: Account) => mails.find((mail) => mail.to === mailAddressOf(id))?.data;

  test("the first and the last day count in the zone of the tenant, not in UTC", async () => {
    const { anna, ben } = await annaAndBen();
    await enterAbsence(stack, anna, ben, "2026-12-25", "2026-12-25");
    const notifiedAt = (instant: string) => {
      setSystemTime(new Date(instant));
      return notify(DEADLINE, [anna]);
    };
    // Noon in UTC is already the next day in Auckland. Nobody has to end the absence.
    expect(await notifiedAt("2026-12-23T12:00:00Z")).toEqual(got([anna, OWN]));
    expect(await notifiedAt("2026-12-24T12:00:00Z")).toEqual(got([anna, OWN], [ben, FOR_ANNA]));
    expect(await notifiedAt("2026-12-25T12:00:00Z")).toEqual(got([anna, OWN]));
  });

  test("the copy names the absent person and leaves out the unsubscribe link", async () => {
    const { anna, ben } = await annaAway();
    const unsubscribeUrl = "https://absent.test/unsubscribe?t=annas";
    await notify(DEADLINE, [anna], { unsubscribeUrl });

    expect(dataFor(ben)).toMatchObject({
      substituteSubjectPrefix: "Vertretung für Anna Berger",
      substituteNames: "Anna Berger",
    });
    expect(JSON.stringify(dataFor(ben))).not.toContain("absent.test");
    expect(dataFor(anna)).toHaveProperty("unsubscribeUrl", unsubscribeUrl);
    expect(dataFor(anna)).not.toHaveProperty("substituteSubjectPrefix");

    const attempts = await selectMany<{ recipientId: string; onBehalfOfUserId: string | null }>(
      stack.db,
      deliveryAttemptsTable,
      { tenantId: anna.tenantId, channel: "email" },
    );
    const onBehalf = attempts.map((row) => [row.recipientId, row.onBehalfOfUserId]);
    expect(Object.fromEntries(onBehalf)).toEqual({ [anna.id]: null, [ben.id]: anna.id });
  });

  test("a caller cannot set the names of a substitution on a normal mail", async () => {
    const anna = await person("Anna Berger");
    const fake = { substituteSubjectPrefix: "Fake", substituteNames: "Fake" };
    expect(await notify(DEADLINE, [anna], fake)).toEqual(got([anna, OWN]));
    expect(JSON.stringify(dataFor(anna))).not.toContain("Fake");
  });

  test("line breaks in a name cannot split the subject line", async () => {
    const { anna, ben } = await annaAway("Anna\r\nBcc: spy@evil.test Berger");
    await notify(DEADLINE, [anna]);
    expect(dataFor(ben)?.["substituteSubjectPrefix"]).toBe(
      "Vertretung für Anna Bcc: spy@evil.test Berger",
    );
  });

  test("no chain: the absence of the substitute does not pass the copy on", async () => {
    const { anna, ben } = await annaAway();
    const carl = await person("Carl Meier", anna);
    await enterAbsence(stack, ben, carl, "2026-12-20", "2026-12-31");
    expect(await notify(DEADLINE, [anna])).toEqual(got([anna, OWN], [ben, FOR_ANNA]));
    expect(await notify(DEADLINE, [ben])).toEqual(
      got([ben, OWN], [carl, "Vertretung für Ben Weber: Frist läuft ab"]),
    );
  });

  test("a substitute who is a recipient anyway gets only their own", async () => {
    const { anna, ben } = await annaAway();
    expect(await notify(DEADLINE, [anna, ben])).toEqual(got([anna, OWN], [ben, OWN]));
  });

  test("a kind for some roles reaches only a substitute with one of them", async () => {
    const anna = await person("Anna Berger", undefined, ["TenantAdmin"]);
    const dora = await person("Dora Lang", anna, ["TenantAdmin"]);
    const ben = await person("Ben Weber", anna);
    const carl = await person("Carl Meier", anna, ["TenantAdmin"]);
    await enterAbsence(stack, anna, ben, "2026-12-20", "2026-12-31");
    await enterAbsence(stack, dora, carl, "2026-12-20", "2026-12-31");
    expect(await notify(ADMINS_ONLY, [anna, dora])).toEqual(
      got([anna, OWN], [dora, OWN], [carl, "Vertretung für Dora Lang: Frist läuft ab"]),
    );
  });

  test.each<Copy>([
    ["of a kind that is not marked for it", REPORT, () => {}],
    ["of a security mail", LOGIN, () => {}],
    ["after the substitute left the tenant", DEADLINE, ({ ben }) => leaveTenant(stack, ben)],
    ["as soon as the absence is ended", DEADLINE, ({ anna }) => endAbsence(stack, anna)],
    [
      "when the day of the tenant cannot be read",
      DEADLINE,
      () => {
        zone.fails = true;
      },
    ],
  ])("the absent person gets it but nobody a copy %s", async (_name, type, change) => {
    const { anna, ben } = await annaAway();
    expect(await notify(DEADLINE, [anna])).toEqual(got([anna, OWN], [ben, FOR_ANNA]));
    await change({ anna, ben });
    expect(await notify(type, [anna])).toEqual(got([anna, OWN]));
  });
});

const CHRISTMAS = { startsOn: "2026-12-24", endsOn: "2026-12-31" };
type Days = Partial<typeof CHRISTMAS>;

const absenceOf = (absent: Account, substitute: Account, days: Days = {}) => ({
  userId: absent.id,
  substituteUserId: substitute.id,
  ...CHRISTMAS,
  ...days,
});
const enter = (as: SessionUser, absent: Account, substitute: Account, days?: Days) =>
  stack.http.writeOk(DeliveryHandlers.createAbsence, absenceOf(absent, substitute, days), as);

/** The refusal as status and message key: "422 absenceOverlap". */
async function refusal(handler: string, payload: unknown, as: SessionUser): Promise<string> {
  const { httpStatus, i18nKey } = await stack.http.writeErr(handler, payload, as);
  return `${httpStatus} ${i18nKey.replace(/^delivery\.errors\./, "")}`;
}
const refusedEntry = (as: SessionUser, absent: Account, substitute: Account, days?: Days) =>
  refusal(DeliveryHandlers.createAbsence, absenceOf(absent, substitute, days), as);

type Listed = {
  readonly id: string;
  readonly personName: string;
  readonly substituteName: string;
  readonly state: string;
  readonly stateText: string;
  readonly canEnd: boolean;
};
const listFor = async (as: SessionUser) =>
  (await stack.http.queryOk<{ rows: Listed[] }>(DeliveryQueries.absences, {}, as)).rows;

describe("entering an absence", () => {
  test("the team leader enters it for anybody; the list says when it starts", async () => {
    const { anna, ben } = await annaAndBen();
    await enter(adminOf(anna), anna, ben);
    expect(await listFor(adminOf(anna))).toEqual([
      expect.objectContaining({
        personName: "Anna Berger",
        substituteName: "Ben Weber",
        state: "upcoming",
        stateText: expect.stringContaining("24"),
        canEnd: true,
      }),
    ]);
  });

  test("a member enters it for themselves but not for somebody else", async () => {
    const { anna, ben } = await annaAndBen();
    expect(await refusedEntry(ben, anna, ben)).toBe("422 absenceOnlyOwn");
    await enter(ben, ben, anna);
  });

  test("somebody of another tenant is neither substitute nor absent person", async () => {
    const anna = await person("Anna Berger");
    const stranger = await person("Fritz Fremd");
    const leader = adminOf(anna);
    expect(await refusedEntry(leader, anna, stranger)).toBe("422 absenceNotMember");
    expect(await refusedEntry(leader, stranger, anna)).toBe("422 absenceNotMember");
  });

  test("impossible people or days are refused, each with its own sentence", async () => {
    const { anna, ben } = await annaAndBen();
    const leader = adminOf(anna);
    const backwards = { startsOn: "2026-12-31", endsOn: "2026-12-24" };
    const past = { startsOn: "2026-12-01", endsOn: "2026-12-10" };
    expect(await refusedEntry(leader, anna, anna)).toBe("422 absenceSamePerson");
    expect(await refusedEntry(leader, anna, ben, backwards)).toBe("422 absenceEndBeforeStart");
    expect(await refusedEntry(leader, anna, ben, past)).toBe("422 absenceInPast");
  });

  test("days that overlap are refused, days right after are fine", async () => {
    const { anna, ben } = await annaAndBen();
    const leader = adminOf(anna);
    await enter(leader, anna, ben);
    const overlapping = { startsOn: "2026-12-30", endsOn: "2027-01-05" };
    expect(await refusedEntry(leader, anna, ben, overlapping)).toBe("422 absenceOverlap");
    await enter(leader, anna, ben, { startsOn: "2027-01-01", endsOn: "2027-01-05" });
  });

  test("two submits at the same time leave exactly one absence", async () => {
    const { anna, ben } = await annaAndBen();
    const leader = adminOf(anna);
    const submit = () =>
      stack.http.write(DeliveryHandlers.createAbsence, absenceOf(anna, ben), leader);
    const responses = await Promise.all([submit(), submit()]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 422]);
    const refused = responses.find(({ status }) => status === 422);
    expect(await refused?.text()).toContain("delivery.errors.absenceOverlap");
    expect(await listFor(leader)).toHaveLength(1);
  });

  test("the form suggests the last substitute while that person is a member", async () => {
    const { anna, ben } = await annaAndBen();
    await enter(anna, anna, ben);
    const suggested = () => stack.http.queryOk(DeliveryQueries.absenceDefaults, {}, anna);
    expect(await suggested()).toHaveProperty("substituteUserId", ben.id);
    await leaveTenant(stack, ben);
    expect(await suggested()).not.toHaveProperty("substituteUserId");
  });
});

describe("seeing and ending an absence", () => {
  test("a member sees the ones that name them, the team leader all", async () => {
    const { anna, ben } = await annaAndBen();
    const carl = await person("Carl Meier", anna);
    const dora = await person("Dora Klein", anna);
    const leader = adminOf(anna);
    await enter(leader, anna, ben);
    await enter(leader, carl, dora);

    const annas = { personName: "Anna Berger", substituteName: "Ben Weber" };
    expect(await listFor(leader)).toHaveLength(2);
    expect(await listFor(anna)).toEqual([expect.objectContaining({ ...annas, canEnd: true })]);
    expect(await listFor(ben)).toEqual([expect.objectContaining({ ...annas, canEnd: false })]);
  });

  test("only the absent person and the team leader end it, and only once", async () => {
    const { anna, ben } = await annaAway();
    const leader = adminOf(anna);
    const foreignLeader = adminOf(await person("Fritz Fremd"));
    const id = (await listFor(leader))[0]?.id;
    const refusedEnd = (as: SessionUser) => refusal(DeliveryHandlers.endAbsence, { id }, as);

    expect(await listFor(foreignLeader)).toEqual([]);
    expect(await refusedEnd(foreignLeader)).toBe("422 absenceNotFound");
    expect(await refusedEnd(ben)).toBe("422 absenceNotFound");
    expect(await listFor(leader)).toEqual([expect.objectContaining({ state: "running" })]);

    await stack.http.writeOk(DeliveryHandlers.endAbsence, { id }, anna);
    const ended = { state: "ended", substituteName: "Ben Weber", canEnd: false };
    expect(await listFor(anna)).toEqual([expect.objectContaining(ended)]);
    expect(await refusedEnd(leader)).toBe("422 absenceAlreadyEnded");
  });
});
