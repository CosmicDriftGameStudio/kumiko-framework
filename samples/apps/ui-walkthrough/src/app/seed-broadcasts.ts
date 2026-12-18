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
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  SECOND_OPERATOR_EMAIL,
  SECOND_OPERATOR_PASSWORD,
} from "./auth-constants";

type Detail = { readonly version: number; readonly state: string; readonly countNow: number };

const DONE_WAIT_STEP_MS = 500;
const DONE_WAIT_STEPS = 40;
const STOP_REASON = "Falscher Termin im Text";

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
        memberships: [],
      })
    ).id,
  );

  const detail = (id: string): Promise<Detail> =>
    stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, second);
  const create = async (subject: string, text: string): Promise<string> =>
    (
      await stack.http.writeOk<{ id: string }>(
        BroadcastHandlers.create,
        { subject, text, scope: BroadcastScope.all, reach: BroadcastReach.allMembers },
        first,
      )
    ).id;
  const submit = async (id: string): Promise<void> => {
    await stack.http.writeOk(
      BroadcastHandlers.submit,
      { id, version: (await detail(id)).version },
      first,
    );
  };
  const approve = async (id: string): Promise<void> => {
    const seen = await detail(id);
    await stack.http.writeOk(
      BroadcastHandlers.approve,
      { id, version: seen.version, expectedCount: seen.countNow },
      second,
    );
  };

  const tell = async (): Promise<void> => {
    // Done once: a second boot against the same database finds the broadcasts and stops.
    const existing = await stack.http.queryOk<{ rows: readonly unknown[] }>(
      BroadcastQueries.list,
      {},
      first,
    );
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

    const stopped = await create(
      "Rechnungen im Januar",
      "Die Rechnungen für Januar kommen eine Woche später.",
    );
    await submit(stopped);
    await approve(stopped);
    await stack.http.writeOk(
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
