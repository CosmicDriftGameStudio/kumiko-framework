import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type {
  AuthSessionCheckResult,
  DeviceSecretIssueResult,
  DeviceSecretIssuer,
  SessionChecker,
  SessionCreator,
  SessionMetadata,
  SessionRenewer,
  SessionRenewResult,
  SessionRevoker,
} from "@cosmicdrift/kumiko-framework/api";

import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { fetchOne, insertOne, transaction, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { SIGN_IN_METHODS } from "@cosmicdrift/kumiko-types/handlers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Clock } from "@cosmicdrift/kumiko-types/tz-context";
import {
  encryptForDirectWrite,
  freshSignInFailure,
  sessionLocaleField,
  sessionTimezoneField,
} from "../shared/index.ts";
import { resolveLiveTenantRoles } from "../tenant/index.ts";
import {
  DEFAULT_SESSION_EXPIRY_MS,
  DEVICE_SECRET_BYTES,
  LAST_SEEN_REFRESH_MS,
  USER_SESSION_ENTITY_NAME,
} from "./constants.ts";
import { revokeSessionsAndAnnounce } from "./revoke-sessions.ts";
import { userSessionEntity, userSessionTable } from "./schema/user-session.ts";

const log = createFallbackLogger("sessions");

const realClock: Clock = { now: () => Temporal.Now.instant() };

type EpochInstant = { readonly epochMilliseconds: number };

type DeviceSessionRow = {
  readonly userId: string;
  readonly tenantId: TenantId;
  readonly revokedAt: unknown;
  readonly expiresAt: EpochInstant;
  readonly deviceSecretFamilyHash: string | null;
  readonly deviceSecretHash: string | null;
  readonly deviceSecretPreviousHash: string | null;
  readonly signedInAt: EpochInstant | null;
  readonly signInMethod: string | null;
};

const SECRET_SEPARATOR = ".";

const randomSecretPart = (): string => randomBytes(DEVICE_SECRET_BYTES).toString("base64url");

// "<family>.<turn>": the family stays for the whole session, the turn changes with every renewal.
// A known family with a turn that is neither current nor previous is a retired secret, not a guess.
function deviceSecretOfFamily(family: string): { readonly secret: string; readonly hash: string } {
  const secret = `${family}${SECRET_SEPARATOR}${randomSecretPart()}`;
  return { secret, hash: hashDeviceSecret(secret) };
}

const familyOf = (secret: string): string => secret.split(SECRET_SEPARATOR, 1)[0] ?? "";

function hashDeviceSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

// Both sides are 64-char hex digests, so the length check leaks nothing.
function deviceSecretHashMatches(presentedHash: string, storedHash: string | null): boolean {
  if (storedHash === null || storedHash.length !== presentedHash.length) return false;
  return timingSafeEqual(Buffer.from(presentedHash), Buffer.from(storedHash));
}

// Why the callbacks live at the raw-DB level rather than going through the
// dispatcher: session-create/revoke/check run on the hot path of every
// login and every request. The (createdAt/revokedAt/ip/userAgent) columns
// already are the audit trail — a dispatcher roundtrip buys nothing.

export type SessionCallbacksOptions = {
  readonly db: DbConnection;
  // Session lifetime. MVP uses a single flat window; per-app policies can
  // come later (e.g. longer for "remember me", shorter for admin).
  readonly expiresInMs?: number;
  // Real time unless a test injects a manual clock to age sessions deterministically.
  readonly clock?: Clock;
};

export type SessionCallbacks = {
  sessionCreator: SessionCreator;
  sessionRevoker: SessionRevoker;
  sessionChecker: SessionChecker;
  deviceSecretIssuer: DeviceSecretIssuer;
  sessionRenewer: SessionRenewer;
};

export function createSessionCallbacks(opts: SessionCallbacksOptions): SessionCallbacks {
  const ttlMs = opts.expiresInMs ?? DEFAULT_SESSION_EXPIRY_MS;
  const { db } = opts;
  const clock = opts.clock ?? realClock;
  const isLiveSessionRow = (
    row: DeviceSessionRow | undefined,
    expectedUserId: string,
  ): row is DeviceSessionRow =>
    row !== undefined &&
    row.userId === expectedUserId &&
    row.revokedAt === null &&
    row.expiresAt.epochMilliseconds > clock.now().epochMilliseconds;

  // Logout, tenant switch and a replayed device secret end one session, hence streamScope "revoked-sessions":
  // without the event a live SSE stream on this sid would outlive its own logout.
  const revokeSession = async (sid: string): Promise<void> => {
    await transaction(db, (tx) =>
      revokeSessionsAndAnnounce(tx, {
        where: { id: sid },
        revokedAt: clock.now(),
        streamScope: "revoked-sessions",
      }),
    );
  };

  return {
    async sessionCreator(user: SessionUser, meta: SessionMetadata): Promise<string> {
      const sid = generateId();
      const now = clock.now();
      const expiresAt = now.add({ milliseconds: ttlMs });
      await insertOne(
        db,
        userSessionTable,
        await encryptForDirectWrite(
          userSessionEntity,
          USER_SESSION_ENTITY_NAME,
          {
            id: sid,
            tenantId: user.tenantId,
            userId: user.id,
            createdAt: now,
            expiresAt,
            lastSeenAt: now,
            ip: meta.ip,
            userAgent: meta.userAgent,
          },
          "sessions:create",
        ),
      );
      return sid;
    },

    sessionRevoker: revokeSession,

    async sessionChecker(sid: string, expectedUserId: string): Promise<AuthSessionCheckResult> {
      const row = await fetchOne<{
        userId: string;
        tenantId: TenantId;
        revokedAt: unknown;
        expiresAt: { epochMilliseconds: number };
        lastSeenAt: { epochMilliseconds: number } | null;
      }>(db, userSessionTable, { id: sid });
      if (!row) return "missing";
      // Cross-user check: if the sid belongs to someone else, treat it
      // identically to "missing" so a compromised sid paired with a valid
      // JWT from a different user gets the same opaque response as a
      // forged sid. No existence oracle on other users' sids.
      if (row.userId !== expectedUserId) return "missing";
      if (row.revokedAt !== null) return "revoked";
      // Temporal-native clock read (Sprint F migration) — keeps the feature
      // free of raw Date.now() for consistency with the rest of the codebase.
      if (row.expiresAt.epochMilliseconds <= clock.now().epochMilliseconds) {
        return "expired";
      }

      // Hourly, not per-request: this check runs on every authenticated
      // request, so a write here has to stay off the hot path.
      const refreshLastSeen = async (): Promise<void> => {
        const nowMs = clock.now().epochMilliseconds;
        if (row.lastSeenAt && row.lastSeenAt.epochMilliseconds + LAST_SEEN_REFRESH_MS > nowMs) {
          return;
        }
        try {
          await updateMany(db, userSessionTable, { lastSeenAt: clock.now() }, { id: sid });
        } catch {
          // fail-open: a refresh failure must not block the session check
        }
      };

      // Lookup errors propagate like an error on the session read above: a 5xx beats serving
      // the JWT's frozen roles while the DB cannot confirm them.
      const [live] = await Promise.all([
        resolveLiveTenantRoles(db, expectedUserId, row.tenantId),
        refreshLastSeen(),
      ]);

      switch (live.kind) {
        case "active":
          return { status: "live", roles: live.roles } as const;
        // Bootstrap/system actors have no user row (rows are only soft-deleted): keep the JWT roles.
        case "unknown_principal":
          return "live";
        case "blocked":
          return "blocked";
        // Every mint path requires a membership, so a missing row means it was revoked.
        case "not_a_member":
          return "not_a_member";
      }
    },

    async deviceSecretIssuer(user: SessionUser): Promise<DeviceSecretIssueResult> {
      const sid = user.sid;
      if (sid === undefined) return { kind: "session_not_live" };
      const row = await fetchOne<DeviceSessionRow>(db, userSessionTable, { id: sid });
      if (!isLiveSessionRow(row, user.id)) return { kind: "session_not_live" };
      if (freshSignInFailure(user) !== null || user.signedInAt === undefined) {
        return { kind: "not_fresh" };
      }
      if (row.deviceSecretHash !== null) return { kind: "exists" };

      const family = randomSecretPart();
      const { secret, hash } = deviceSecretOfFamily(family);
      // Conditional on "no secret yet": two concurrent issues cannot both
      // hand out a secret for the same session.
      const updated = await updateMany(
        db,
        userSessionTable,
        {
          deviceSecretFamilyHash: hashDeviceSecret(family),
          deviceSecretHash: hash,
          signedInAt: Temporal.Instant.fromEpochMilliseconds(user.signedInAt * 1000),
          signInMethod: user.signInMethod ?? null,
        },
        { id: sid, userId: user.id, revokedAt: null, deviceSecretHash: null },
      );
      if (updated.length === 0) {
        const current = await fetchOne<DeviceSessionRow>(db, userSessionTable, { id: sid });
        return isLiveSessionRow(current, user.id) && current.deviceSecretHash !== null
          ? { kind: "exists" }
          : { kind: "session_not_live" };
      }
      return {
        kind: "issued",
        deviceSecret: secret,
        expiresAt: Temporal.Instant.fromEpochMilliseconds(
          row.expiresAt.epochMilliseconds,
        ).toString(),
      };
    },

    async sessionRenewer(input: {
      readonly sessionId: string;
      readonly deviceSecret: string;
    }): Promise<SessionRenewResult> {
      const invalid = { kind: "invalid" } as const;
      const row = await fetchOne<DeviceSessionRow>(db, userSessionTable, { id: input.sessionId });
      if (
        row === undefined ||
        !isLiveSessionRow(row, row.userId) ||
        row.deviceSecretHash === null
      ) {
        return invalid;
      }
      const presentedHash = hashDeviceSecret(input.deviceSecret);
      const matchesCurrent = deviceSecretHashMatches(presentedHash, row.deviceSecretHash);
      const matchesPrevious =
        !matchesCurrent && deviceSecretHashMatches(presentedHash, row.deviceSecretPreviousHash);
      if (!matchesCurrent && !matchesPrevious) {
        const family = hashDeviceSecret(familyOf(input.deviceSecret));
        if (deviceSecretHashMatches(family, row.deviceSecretFamilyHash)) {
          // A retired secret means two holders, and one of them copied it: the session ends for both.
          log.warn("retired device secret presented again; session revoked", {
            sessionId: input.sessionId,
            userId: row.userId,
            tenantId: row.tenantId,
          });
          await revokeSession(input.sessionId);
        }
        return invalid;
      }

      // Same checks the session checker runs on every request, so a renewal
      // cannot resurrect a blocked user or a removed membership.
      const live = await resolveLiveTenantRoles(db, row.userId, row.tenantId);
      if (live.kind !== "active") return invalid;

      // Compare-and-swap on the stored hashes: of two concurrent renewals from
      // the same state exactly one rotates, the other matches no row.
      // Using the current secret retires the previous one; using the previous
      // one (the client lost the last response) keeps it valid until the new
      // current secret has been used once.
      const next = deviceSecretOfFamily(familyOf(input.deviceSecret));
      const updated = matchesCurrent
        ? await updateMany(
            db,
            userSessionTable,
            { deviceSecretHash: next.hash, deviceSecretPreviousHash: row.deviceSecretHash },
            { id: input.sessionId, revokedAt: null, deviceSecretHash: row.deviceSecretHash },
          )
        : await updateMany(
            db,
            userSessionTable,
            { deviceSecretHash: next.hash },
            {
              id: input.sessionId,
              revokedAt: null,
              deviceSecretHash: row.deviceSecretHash,
              deviceSecretPreviousHash: row.deviceSecretPreviousHash,
            },
          );
      if (updated.length === 0) return invalid;

      const session: SessionUser = {
        id: row.userId,
        tenantId: row.tenantId,
        roles: live.roles,
        sid: input.sessionId,
        ...sessionTimezoneField(live.timezone),
        ...sessionLocaleField(live.locale),
        // The original sign-in, never "now": a renewal must not pass a
        // fresh-sign-in check.
        ...(row.signedInAt !== null && {
          signedInAt: Math.floor(row.signedInAt.epochMilliseconds / 1000),
        }),
        ...(isOneOf(SIGN_IN_METHODS, row.signInMethod) && { signInMethod: row.signInMethod }),
      };
      return { kind: "renewed", session, deviceSecret: next.secret };
    },
  };
}
