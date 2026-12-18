// Two operators and four broadcast messages for the operator masks: a draft, one waiting for
// approval, one stopped and one that went out. Goes through the real handlers, so the approval
// rule and the frozen recipient count are the ones the app enforces.

import { seedAdmin } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  BroadcastHandlers,
  BroadcastQueries,
  BroadcastReach,
  BroadcastScope,
  BroadcastState,
} from "@cosmicdrift/kumiko-bundled-features/broadcasts";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  NORDLICHT_TENANT_ID,
  NORDLICHT_TENANT_NAME,
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  SECOND_OPERATOR_EMAIL,
  SECOND_OPERATOR_PASSWORD,
} from "./auth-constants";

type Detail = { readonly version: number; readonly state: string; readonly countNow: number };

const DONE_WAIT_STEP_MS = 500;
const DONE_WAIT_STEPS = 40;
const STOP_REASON = "Falscher Termin im Text";
const REJECT_NOTE = "Die Umfrage braucht erst eine Einwilligung, bitte den Absatz dazu ergänzen.";
const SCHEDULED_AT = "2027-01-04T08:00:00Z";

export const seedBroadcasts: SeedFn = async (stack) => {
  const operatorOf = (id: string): SessionUser => ({
    id: id as SessionUser["id"],
    tenantId: SYSTEM_TENANT_ID,
    roles: ["SystemAdmin"],
  });
  const first = operatorOf(
    (
      await seedAdmin(stack.db, {
        email: PLATFORM_ADMIN_EMAIL,
        password: PLATFORM_ADMIN_PASSWORD,
        displayName: "Plattform-Admin",
        emailVerified: true,
        globalRoles: ["SystemAdmin"],
        memberships: [],
      })
    ).id,
  );
  const second = operatorOf(
    (
      await seedAdmin(stack.db, {
        email: SECOND_OPERATOR_EMAIL,
        password: SECOND_OPERATOR_PASSWORD,
        displayName: "Zweite Betreiberin",
        emailVerified: true,
        globalRoles: ["SystemAdmin"],
        // The browser login needs a membership; the same one the first operator gets in seed-templates.
        memberships: [
          {
            tenantId: NORDLICHT_TENANT_ID as TenantId,
            tenantKey: "nordlicht",
            tenantName: NORDLICHT_TENANT_NAME,
            roles: ["TenantAdmin"],
          },
        ],
      })
    ).id,
  );

  // Operators sit on the system tenant without a membership, so the HTTP session check would refuse them.
  const write = async <T = unknown>(
    type: string,
    payload: unknown,
    as: SessionUser,
  ): Promise<T> => {
    const result = await stack.dispatcher.write(type, payload, as);
    if (!result.isSuccess) {
      throw new Error(`seed-broadcasts: ${type} failed: ${JSON.stringify(result)}`);
    }
    return result.data as T;
  };
  const detail = async (id: string): Promise<Detail> =>
    (await stack.dispatcher.query(BroadcastQueries.detail, { id }, second)) as Detail;
  const create = async (subject: string, text: string, sendAt?: string): Promise<string> =>
    (
      await write<{ id: string }>(
        BroadcastHandlers.create,
        {
          subject,
          text,
          scope: BroadcastScope.all,
          reach: BroadcastReach.allMembers,
          ...(sendAt !== undefined && { sendAt }),
        },
        first,
      )
    ).id;
  const submit = async (id: string): Promise<void> => {
    await write(BroadcastHandlers.submit, { id, version: (await detail(id)).version }, first);
  };
  const approve = async (id: string): Promise<void> => {
    const seen = await detail(id);
    await write(
      BroadcastHandlers.approve,
      { id, version: seen.version, expectedCount: seen.countNow },
      second,
    );
  };

  const tell = async (): Promise<void> => {
    // Done once: a second boot against the same database finds the broadcasts and stops.
    const existing = (await stack.dispatcher.query(BroadcastQueries.list, {}, first)) as {
      rows: readonly unknown[];
    };
    if (existing.rows.length > 0) return;

    await create(
      "Neue Öffnungszeiten der Hotline",
      "Ab Januar erreichst du uns montags bis freitags von 8 bis 17 Uhr.",
    );

    const waiting = await create(
      "Wartung am Samstag",
      "Am Samstag ist der Dienst von 6 bis 7 Uhr nicht erreichbar.",
    );
    await submit(waiting);

    const turnedDown = await create(
      "Umfrage zur Hotline",
      "Bitte nimm an unserer kurzen Umfrage zur neuen Hotline teil.",
    );
    await submit(turnedDown);
    await write(
      BroadcastHandlers.reject,
      { id: turnedDown, version: (await detail(turnedDown)).version, note: REJECT_NOTE },
      second,
    );

    const scheduled = await create(
      "Jahreswechsel: Ihre Abrechnung",
      "Zum Jahreswechsel stellen wir die Abrechnung auf das neue Format um.",
      SCHEDULED_AT,
    );
    await submit(scheduled);
    await approve(scheduled);

    const stopped = await create(
      "Rechnungen im Januar",
      "Die Rechnungen für Januar kommen eine Woche später.",
    );
    await submit(stopped);
    await approve(stopped);
    await write(
      BroadcastHandlers.stop,
      { id: stopped, version: (await detail(stopped)).version, reason: STOP_REASON },
      second,
    );

    const sent = await create(
      "Neue Funktion: Mitteilungen",
      "In den Einstellungen lässt sich jetzt wählen, welche Mitteilungen per E-Mail kommen.",
    );
    await submit(sent);
    await approve(sent);
    // The send job runs in the background; the seed does not fail when it is slow.
    for (let step = 0; step < DONE_WAIT_STEPS; step++) {
      if ((await detail(sent)).state === BroadcastState.done) return;
      await new Promise((resolve) => setTimeout(resolve, DONE_WAIT_STEP_MS));
    }
  };
  void tell().catch((error: unknown) => {
    process.stderr.write(`seed-broadcasts failed: ${String(error)}\n`);
  });
};
