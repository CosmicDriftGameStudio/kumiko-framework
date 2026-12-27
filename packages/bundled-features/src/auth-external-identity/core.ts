import {
  createSystemUser,
  type HandlerContext,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  NotFoundError,
  validationErrorFromZod,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
  AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
  gateEnforceLockout,
  gateResolveAuthUser,
  gateVerifyPassword,
  parseAuthUserRow,
  sessionForVerifiedUser,
} from "../auth-email-password/index.ts";
import { credentialsChangedSince } from "../auth-foundation/index.ts";
import { decryptStoredUserEmail, hashPassword } from "../shared/index.ts";
import { UserQueries } from "../user/index.ts";
import { createAccount, type NewAccount } from "./account.ts";
import type { AppleGrant } from "./apple-client.ts";
import type { ExternalIdentityProvider } from "./constants.ts";
import type { VerifiedProviderIdentity } from "./credential.ts";
import {
  emailNotVerified,
  identityTaken,
  invalidIdentityToken,
  unknownIdentity,
} from "./errors.ts";
import { withFeatureRights } from "./handlers/server-step.write.ts";
import {
  createIdentity,
  identityDb,
  keepAppleGrant,
  lockAndFindIdentity,
  lockIdentitiesOfUser,
} from "./identities.ts";
import type { ResolvedExternalIdentityOptions } from "./options.ts";
import {
  hasProvenFreshSignIn,
  staleForIdentityChange,
  withProviderSignIn,
} from "./provider-freshness.ts";
import { externalIdentityTable } from "./schema/external-identity.ts";

export type ExternalSignIn = {
  readonly kind: "auth-session";
  readonly session: SessionUser;
  /** What `onSignedIn` returned; the exchange route answers with it. */
  readonly appData?: unknown;
};

// The device generates the secret, so no response (which the idempotency store caches) ever carries one.
// The length floor keeps out anything a person would type.
export const guestSecretSchema = z.string().min(32).max(128);

function parseStartData(
  options: ResolvedExternalIdentityOptions,
  raw: unknown,
):
  | { readonly ok: true; readonly startData: unknown }
  | { readonly ok: false; failure: WriteFailure } {
  if (raw === undefined) return { ok: true, startData: undefined };
  const parsed = (options.newAccount?.startDataSchema ?? z.never()).safeParse(raw);
  return parsed.success
    ? { ok: true, startData: parsed.data }
    : { ok: false, failure: writeFailure(validationErrorFromZod(parsed.error)) };
}

async function sessionForIdentity(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  identity: { readonly id: string; readonly userId: string },
  verified: VerifiedProviderIdentity,
): Promise<WriteResult<ExternalSignIn>> {
  // A parallel unlink or account claim must not be followed by a fresh session.
  const db = identityDb(ctx);
  await lockIdentitiesOfUser(db, identity.userId);
  const still = await db
    .global(externalIdentityTable)
    .fetchOne<{ linkedWithoutFreshSignIn: boolean }>({ id: identity.id });
  const changed = await credentialsChangedSince(
    ctx.services.redis,
    identity.userId,
    verified.startedAtMs,
  );
  if (!still || changed) return invalidIdentityToken();
  await keepAppleGrant(db, identity.id, verified.appleGrant);
  const account = { userId: identity.userId, isNewAccount: false };
  const used = { id: identity.id, ...still };
  return providerSession(ctx, options, verified, account, used);
}

async function providerSession(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  verified: VerifiedProviderIdentity,
  account: { readonly userId: string; readonly isNewAccount: boolean },
  usedIdentity: { readonly id: string; readonly linkedWithoutFreshSignIn: boolean },
): Promise<WriteResult<ExternalSignIn>> {
  const signedIn = await sessionForVerifiedUser(ctx, { userId: account.userId });
  if (!signedIn.isSuccess) return signedIn;
  const { session } = signedIn.data;
  const appData = await options.onSignedIn?.(ctx, { ...account, provider: verified.provider });
  return {
    isSuccess: true,
    data: {
      kind: "auth-session",
      // A replayable token signs in, but must not be able to add or remove a sign-in method.
      session: verified.nonceBound ? withProviderSignIn(session, usedIdentity) : session,
      ...(appData !== undefined && { appData }),
    },
  };
}

async function signIn(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  input: { readonly identity: VerifiedProviderIdentity; readonly startData?: unknown },
): Promise<WriteResult<ExternalSignIn>> {
  const start = parseStartData(options, input.startData);
  if (!start.ok) return start.failure;
  const { provider, claims } = input.identity;
  const { subject } = claims;
  const db = identityDb(ctx);
  const known = await lockAndFindIdentity(db, provider, subject);
  if (known) return sessionForIdentity(ctx, options, known, input.identity);

  const existing = await options.findExistingUser?.(ctx, { ...claims, provider });
  if (existing !== undefined) {
    const { userId, linkedWithoutFreshSignIn } = existing;
    const adopted = await createIdentity(
      db,
      { userId, provider, subject, linkedWithoutFreshSignIn },
      input.identity.appleGrant,
    );
    if (!adopted.isSuccess) return adopted;
    const identity = { id: String(adopted.data.id), userId };
    return sessionForIdentity(ctx, options, identity, input.identity);
  }
  if (options.knownAccountsOnly) return unknownIdentity();

  const account = await createAccount(ctx, options, {
    provider,
    claims,
    startData: start.startData,
  });
  if (!account.isSuccess) return account;
  const { userId } = account.data;
  const created = await createIdentity(
    db,
    { userId, provider, subject },
    input.identity.appleGrant,
  );
  if (!created.isSuccess) return created;
  const newAccount = { userId, isNewAccount: true };
  const signUp = { id: String(created.data.id), linkedWithoutFreshSignIn: false };
  return providerSession(ctx, options, input.identity, newAccount, signUp);
}

export const signInWithIdentity = withFeatureRights(signIn);

async function mayAttachIdentity(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  userId: string,
): Promise<boolean> {
  const me = parseAuthUserRow(
    await ctx.dispatch.queryAs(createSystemUser(SYSTEM_TENANT_ID), UserQueries.findForAuth, {
      id: userId,
    }),
  );
  if (me?.emailVerified === true) return true;
  if (!options.isTrustedUnverifiedEmail || me?.email === undefined) return false;
  const email = await decryptStoredUserEmail(me.email, "external-identity:link");
  return email !== null && options.isTrustedUnverifiedEmail(email);
}

// The password login's own gates, so a guess here counts towards the same lockout.
// ponytail: the default limits; an app's `accountLockout` settings are not visible here.
async function provePassword(
  ctx: HandlerContext,
  userId: string,
  password: string,
): Promise<WriteFailure | undefined> {
  const me = parseAuthUserRow(
    await ctx.dispatch.queryAs(createSystemUser(SYSTEM_TENANT_ID), UserQueries.findForAuth, {
      id: userId,
    }),
  );
  const found = await gateResolveAuthUser(me, password);
  if (!found.ok) return found.result;
  const open = await gateEnforceLockout(ctx, userId);
  if (!open.ok) return open.result;
  const verified = await gateVerifyPassword(
    ctx,
    found.value,
    password,
    AUTH_LOCKOUT_DEFAULT_MAX_FAILED_ATTEMPTS,
    AUTH_LOCKOUT_DEFAULT_DURATION_MINUTES,
  );
  return verified.ok ? undefined : verified.result;
}

async function link(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  input: {
    readonly user: SessionUser;
    readonly identity: VerifiedProviderIdentity;
    readonly password?: string;
  },
): Promise<WriteResult<{ readonly id: string }>> {
  // A new sign-in method outlives a password change, so a left-open or stolen session must not add one.
  // A token principal is not a sign-in, so `freshSignInToLink: { off }` does not cover it.
  const byPassword = input.password !== undefined && input.user.pat === undefined;
  if (byPassword) {
    const refused = await provePassword(ctx, input.user.id, input.password ?? "");
    if (refused) return refused;
  } else if (options.linkNeedsFreshSignIn || input.user.pat !== undefined) {
    const stale = staleForIdentityChange(input.user);
    if (stale) return stale;
  }
  // Whoever registered an unconfirmed address may not own it, and a password reset by the owner keeps identities.
  if (!(await mayAttachIdentity(ctx, options, input.user.id))) return emailNotVerified();

  const { provider, claims } = input.identity;
  const { subject } = claims;
  const db = identityDb(ctx);
  const known = await lockAndFindIdentity(db, provider, subject);
  if (known) {
    if (known.userId !== input.user.id) return identityTaken();
    await keepAppleGrant(db, known.id, input.identity.appleGrant);
    return { isSuccess: true, data: { id: known.id } };
  }
  // Same lock order as signing in: the provider key first, then the account.
  await lockIdentitiesOfUser(db, input.user.id);
  const changed = await credentialsChangedSince(
    ctx.services.redis,
    input.user.id,
    input.identity.startedAtMs,
  );
  if (changed) return invalidIdentityToken();
  const created = await createIdentity(
    db,
    {
      userId: input.user.id,
      provider,
      subject,
      linkedWithoutFreshSignIn: !byPassword && !hasProvenFreshSignIn(input.user),
    },
    input.identity.appleGrant,
  );
  if (!created.isSuccess) return created;
  return { isSuccess: true, data: { id: String(created.data.id) } };
}

/**
 * `user` must be the calling handler's `event.user`: the identity is attached to that account.
 * `password` is that account's own one, for a session without a fresh sign-in (e.g. a guest whose
 * device keeps the password): once verified it proves as much as a fresh sign-in.
 */
export const linkIdentity = withFeatureRights(link);

async function createGuest(
  ctx: HandlerContext,
  options: ResolvedExternalIdentityOptions,
  input: { readonly secret: string; readonly startData?: unknown },
): Promise<WriteResult<NewAccount>> {
  const secret = guestSecretSchema.safeParse(input.secret);
  if (!secret.success) return writeFailure(validationErrorFromZod(secret.error));
  const start = parseStartData(options, input.startData);
  if (!start.ok) return start.failure;
  return createAccount(ctx, options, {
    provider: "guest",
    claims: undefined,
    startData: start.startData,
    passwordHash: await hashPassword(secret.data),
  });
}

export const createGuestAccount = withFeatureRights(createGuest);

async function adopt(
  ctx: HandlerContext,
  input: {
    readonly userId: string;
    readonly provider: ExternalIdentityProvider;
    readonly subject: string;
    /** Set it for a mapping of unknown origin: signing in with it then removes no unmarked one. */
    readonly linkedWithoutFreshSignIn?: boolean;
    /** A refresh token your own code already holds, so the migrated sign-in stays revocable. */
    readonly appleGrant?: AppleGrant;
  },
): Promise<WriteResult<{ readonly id: string; readonly created: boolean }>> {
  const db = identityDb(ctx);
  const known = await lockAndFindIdentity(db, input.provider, input.subject);
  if (known) {
    if (known.userId !== input.userId) return identityTaken();
    await keepAppleGrant(db, known.id, input.appleGrant);
    return { isSuccess: true, data: { id: known.id, created: false } };
  }
  const user = parseAuthUserRow(
    await ctx.dispatch.queryAs(createSystemUser(SYSTEM_TENANT_ID), UserQueries.findForAuth, {
      id: input.userId,
    }),
  );
  if (!user || user.isDeleted) return writeFailure(new NotFoundError("user", input.userId));
  const { appleGrant, ...row } = input;
  const created = await createIdentity(db, row, appleGrant);
  if (!created.isSuccess) return created;
  return { isSuccess: true, data: { id: String(created.data.id), created: true } };
}

/**
 * Maps a provider subject to an account that already exists, e.g. while migrating an own mapping
 * table. Server code only: no token is checked, so never pass it values a device sent.
 */
export const adoptIdentity = withFeatureRights(adopt);
