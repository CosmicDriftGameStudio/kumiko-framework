// The answer never depends on whether the address already asked, has an account or is a
// member, and no mail goes to it.

import { createSystemUser, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { AuthErrors } from "../../auth-email-password/index.ts";
import { unprocessable } from "../../shared/index.ts";
import { joinRequestExecutor, joinRequestsTable } from "../join-link.ts";
import { invalidJoinLink, openLink, TokenSchema } from "../open-link.ts";

const log = createFallbackLogger("join-link");
const MAX_OPEN_REQUESTS = 200;

export function createJoinRequestHandler(secret: string) {
  return defineWriteHandler({
    name: "join-request",
    schema: z.object({
      token: TokenSchema,
      name: z.string().trim().min(1).max(120),
      email: z.email().max(320),
    }),
    access: { roles: ["anonymous"], anySignedIn: true, personalData: "public-intake" },
    tenantlessAnonymous: true,
    systemScope: true,
    // A parents' group on one club-house Wi-Fi asks in the same evening.
    rateLimit: { per: "ip+handler", limit: 40, windowSeconds: 3600 },
    additionalRateLimits: [
      { per: { payloadField: "email" }, limit: 3, windowSeconds: 86_400, normalize: "email" },
    ],
    agent: { expose: false },
    description:
      "Asks to join the company behind an open invite link with a name and an email address; an administrator decides, and the answer never reveals whether the address is already known.",
    handler: async (event, ctx) => {
      const link = await openLink(ctx, event.payload.token, secret);
      if (!link) return writeFailure(invalidJoinLink());
      const { db, tenantId } = link;
      const requested = { isSuccess: true as const, data: { kind: "requested" as const } };
      const email = event.payload.email.toLowerCase();

      // Before the lookup by address: a full list answers known and unknown addresses alike.
      const open = (await db.selectMany(joinRequestsTable, { tenantId })).length;
      if (open >= MAX_OPEN_REQUESTS) {
        log.warn("join request refused: too many open requests", { tenantId, open });
        return unprocessable(AuthErrors.joinRequestsFull, "auth.errors.joinRequestsFull");
      }
      if (await db.fetchOne(joinRequestsTable, { tenantId, email })) return requested;
      const created = await joinRequestExecutor.create(
        { name: event.payload.name, email, announces: open === 0 },
        createSystemUser(tenantId),
        db,
      );
      // unique_violation: a concurrent request for the same address won the index.
      if (!created.isSuccess && created.error.code !== "unique_violation") return created;
      return requested;
    },
  });
}
