import type { ContractQueryAs, ContractWriteAs } from "@cosmicdrift/kumiko-types/handler-contract";
import type {
  ActiveMembershipResult,
  EscapeHatchDeclaration,
  EscapeHatchReporter,
  MemberReader,
  WriteResult,
} from "@cosmicdrift/kumiko-types/handlers";
import { escapeHatchFor } from "@cosmicdrift/kumiko-types/handlers";
import type { LifecycleHookFn } from "@cosmicdrift/kumiko-types/hooks";
import { isTokenBoundScope } from "../api/request-context-scopes.ts";
import { withSystemDbUnsafeRawGrant, withUnsafeRawGrant } from "../db/tenant-db.ts";
import { isTokenSession } from "../engine/cross-tenant.ts";
import { SYSTEM_ROLE, SYSTEM_USER_ID } from "../engine/system-user.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import type { HandlerContext, SessionUser } from "../engine/types/index.ts";

import { AccessDeniedError, FrameworkReasons, InternalError } from "../errors/index.ts";
import { attachOutsideTransaction } from "./attach-outside-transaction.ts";
import { bindContractQueryAs, bindContractWriteAs } from "./contract-dispatch.ts";

export type QueryAsFn = (user: SessionUser, qn: string, payload: unknown) => Promise<unknown>;
export type WriteAsFn = (user: SessionUser, qn: string, payload: unknown) => Promise<WriteResult>;
export type ResolveActiveMembershipFn = (
  userId: string,
  tenantId: TenantId,
) => Promise<ActiveMembershipResult>;
export type ProjectionReader = HandlerContext["dispatch"]["queryProjection"];
export type IdentitySwitch = { readonly queryAs: QueryAsFn; readonly writeAs: WriteAsFn };
export type GatedIdentitySwitch = {
  readonly queryAs: ContractQueryAs;
  readonly writeAs: ContractWriteAs;
};
export type IdentitySwitchAudit = {
  readonly reason: string | undefined;
  readonly report: EscapeHatchReporter;
};

export function isSystemIdentity(user: SessionUser): boolean {
  return user.id === SYSTEM_USER_ID || user.roles.includes(SYSTEM_ROLE);
}

function hasSameClaims(caller: SessionUser, asUser: SessionUser): boolean {
  if (caller.claims === asUser.claims) return true;
  const callerClaims = caller.claims ?? {};
  const asUserClaims = asUser.claims ?? {};
  const keys = Object.keys(callerClaims);
  if (keys.length !== Object.keys(asUserClaims).length) return false;
  return keys.every(
    (key) =>
      Object.hasOwn(asUserClaims, key) &&
      Bun.deepEquals(callerClaims[key], asUserClaims[key], true),
  );
}

// claims drive ownership row filters and origin makes a ctx read-only, so both must match exactly.
export function isSelfDelegation(caller: SessionUser, asUser: SessionUser): boolean {
  return (
    asUser.id === caller.id &&
    asUser.tenantId === caller.tenantId &&
    asUser.origin === caller.origin &&
    asUser.roles.every((role) => caller.roles.includes(role)) &&
    hasSameClaims(caller, asUser)
  );
}

export function isIdentitySwitchAllowed(
  caller: SessionUser | undefined,
  asUser: SessionUser,
  hasGrant: boolean,
): boolean {
  if (hasGrant) return true;
  if (isSystemIdentity(asUser) || caller === undefined) return false;
  return isSelfDelegation(caller, asUser);
}

// guard:dup-ok error factory; only message and reason differ from unsafeAllTenantsDenied
export function systemIdentitySwitchDenied(callerLabel: string): AccessDeniedError {
  return new AccessDeniedError({
    message:
      `${callerLabel} may not switch identity to SYSTEM — declare r.systemScope() or ` +
      'escapeHatch: { reason, grants: ["systemIdentity"] } on it',
    details: { reason: FrameworkReasons.systemIdentitySwitchDenied },
  });
}

export function identitySwitchDenied(callerLabel: string, asUser: SessionUser): AccessDeniedError {
  if (isSystemIdentity(asUser)) return systemIdentitySwitchDenied(callerLabel);
  return new AccessDeniedError({
    message:
      `${callerLabel} may only switch identity to its own caller (same user, tenant, claims and ` +
      'a subset of its roles) — declare r.systemScope() or escapeHatch: { reason, grants: ["systemIdentity"] } on it',
    details: { reason: FrameworkReasons.identitySwitchDenied },
  });
}

export function unsafeAllTenantsDenied(callerLabel: string): AccessDeniedError {
  return new AccessDeniedError({
    message:
      `${callerLabel} may not call ctx.dispatch.queryProjection(..., { unsafeAllTenants: true }) — declare ` +
      'r.systemScope() or escapeHatch: { reason, grants: ["systemIdentity"] } on it',
    details: { reason: FrameworkReasons.unsafeAllTenantsDenied },
  });
}

function tokenSessionTenantBoundDenied(callerLabel: string, what: string): AccessDeniedError {
  return new AccessDeniedError({
    message: `${callerLabel} may not ${what} in a token session: it never leaves its own tenant`,
    details: { reason: FrameworkReasons.tokenSessionTenantBound },
  });
}

type GatedIdentitySwitchSource = {
  readonly ungated: IdentitySwitch;
  readonly caller: SessionUser | undefined;
  readonly report?: EscapeHatchReporter;
};

type MemberReaderAudit = IdentitySwitchAudit & { readonly tenantId: TenantId };

type GatedMemberReaderSource = {
  readonly ungated: MemberReader;
  readonly audit?: MemberReaderAudit;
};

// Reverse-lookup so withHookEscapeHatchGrant can re-gate the SAME ungated pair (and caller) under a narrower grant.
const sourceByGated = new WeakMap<QueryAsFn | WriteAsFn, GatedIdentitySwitchSource>();
// Same idea, for ctx.dispatch.queryAsMember — a single function rather than a pair.
const ungatedMemberReaderByGated = new WeakMap<MemberReader, GatedMemberReaderSource>();

function reportGrantedSwitch(
  caller: SessionUser | undefined,
  asUser: SessionUser,
  hasGrant: boolean,
  audit: IdentitySwitchAudit | undefined,
): void {
  // skip: no audit wired, switch wasn't grant-gated, or grant carries no reason to report
  if (!audit || !hasGrant || audit.reason === undefined) return;
  // skip: caller switching to themselves isn't a privilege escalation worth auditing
  if (caller !== undefined && isSelfDelegation(caller, asUser)) return;
  audit.report("identity-switch", audit.reason, { id: asUser.id, tenantId: asUser.tenantId });
}

function isTokenCaller(caller: SessionUser | undefined): boolean {
  return caller !== undefined ? isTokenSession(caller) : isTokenBoundScope();
}

export function createGatedIdentitySwitch(
  callerLabel: string,
  caller: SessionUser | undefined,
  hasGrant: boolean,
  ungated: IdentitySwitch,
  audit?: IdentitySwitchAudit,
): GatedIdentitySwitch {
  const assertSwitchAllowed = (asUser: SessionUser): void => {
    if (!isIdentitySwitchAllowed(caller, asUser, hasGrant)) {
      throw identitySwitchDenied(callerLabel, asUser);
    }
    // A grant never carries a token session into another tenant; SYSTEM inside its own tenant stays open.
    if (isTokenCaller(caller) && asUser.tenantId !== caller?.tenantId) {
      throw tokenSessionTenantBoundDenied(callerLabel, "switch identity into another tenant");
    }
    reportGrantedSwitch(caller, asUser, hasGrant, audit);
  };
  const queryAs = bindContractQueryAs(async (asUser, qn, payload) => {
    assertSwitchAllowed(asUser);
    return ungated.queryAs(asUser, qn, payload);
  });
  const writeAs = bindContractWriteAs(async (asUser, qn, payload) => {
    assertSwitchAllowed(asUser);
    return ungated.writeAs(asUser, qn, payload);
  });
  const gated: GatedIdentitySwitch = { queryAs, writeAs };
  const source: GatedIdentitySwitchSource = { ungated, caller, report: audit?.report };
  sourceByGated.set(queryAs, source);
  sourceByGated.set(writeAs, source);
  return gated;
}

// ctx.dispatch.queryAsMember's gate: the caller never names the target identity up
// front (it's resolved internally), so this is a flat allow/deny.
export function createGatedMemberReader(
  callerLabel: string,
  allowSystemIdentity: boolean,
  ungated: MemberReader,
  audit?: MemberReaderAudit,
): MemberReader {
  const gated: MemberReader = async (userId, qn, payload) => {
    if (!allowSystemIdentity) throw systemIdentitySwitchDenied(callerLabel);
    if (audit?.reason !== undefined) {
      audit.report("identity-switch", audit.reason, { id: userId, tenantId: audit.tenantId });
    }
    return ungated(userId, qn, payload);
  };
  ungatedMemberReaderByGated.set(gated, { ungated, audit });
  return gated;
}

type GatedProjectionReaderSource = {
  readonly ungated: ProjectionReader;
  readonly report?: EscapeHatchReporter;
  readonly caller?: SessionUser;
};

// Same idea, for ctx.dispatch.queryProjection — a single function rather than a pair.
const ungatedProjectionReaderByGated = new WeakMap<ProjectionReader, GatedProjectionReaderSource>();

// ctx.dispatch.queryProjection's gate: only { unsafeAllTenants: true } on a projection with a
// tenant column is grant-checked — a plain call always passes through, tenant-scoped
// by the projection's own table, and the flag is a no-op on a tenant-less one.
export function createGatedProjectionReader(
  callerLabel: string,
  hasGrant: boolean,
  ungated: ProjectionReader,
  audit?: IdentitySwitchAudit,
  projectionHasTenantColumn: (qualifiedName: string) => boolean = () => true,
  caller?: SessionUser,
): ProjectionReader {
  const gated = async <T = Record<string, unknown>>(
    qualifiedName: string,
    options?: { readonly unsafeAllTenants?: boolean },
  ): Promise<readonly T[]> => {
    if (options?.unsafeAllTenants === true && projectionHasTenantColumn(qualifiedName)) {
      if (!hasGrant) throw unsafeAllTenantsDenied(callerLabel);
      if (isTokenCaller(caller)) {
        throw tokenSessionTenantBoundDenied(callerLabel, "read a projection across tenants");
      }
      if (audit?.reason !== undefined) {
        audit.report("unsafe-all-tenants", audit.reason);
      }
    }
    return ungated<T>(qualifiedName, options);
  };
  ungatedProjectionReaderByGated.set(gated, { ungated, report: audit?.report, caller });
  return gated;
}

// Reads own keys only — never touch a property of a resolved value, which may be a Proxy that throws on any get.
function readMember(namespace: object | undefined, key: string): unknown {
  if (namespace === undefined || !(key in namespace)) return undefined;
  return Reflect.get(namespace, key);
}

function readObjectMember(namespace: object | undefined, key: string): object | undefined {
  const value = readMember(namespace, key);
  return typeof value === "object" && value !== null ? value : undefined;
}

function readFunctionMember<
  TFn extends QueryAsFn | WriteAsFn | ResolveActiveMembershipFn | MemberReader | ProjectionReader,
>(namespace: object | undefined, key: string): TFn | undefined {
  const value = readMember(namespace, key);
  return typeof value === "function" ? (value as TFn) : undefined; // @cast-boundary engine-bridge — checked via typeof above
}

function unavailableIdentitySwitchFn(callerLabel: string, kind: "queryAs" | "writeAs") {
  return (
    // guard:dup-ok a throw-only stub; the message is its whole content
    async () => {
      throw new InternalError({
        message: `${callerLabel}: this context has no ${kind} to switch identity with.`,
      });
    }
  );
}

function deniedResolveActiveMembership(callerLabel: string): ResolveActiveMembershipFn {
  return async () => {
    throw systemIdentitySwitchDenied(callerLabel);
  };
}

// Fail-closed fallback for a ctx not built by the dispatcher bridge (unit-test stub, duplicated module instance).
function fallbackUngatedIdentitySwitch(
  callerLabel: string,
  ctxQueryAs: QueryAsFn | undefined,
  ctxWriteAs: WriteAsFn | undefined,
): IdentitySwitch {
  return {
    queryAs: ctxQueryAs ?? unavailableIdentitySwitchFn(callerLabel, "queryAs"),
    writeAs: ctxWriteAs ?? unavailableIdentitySwitchFn(callerLabel, "writeAs"),
  };
}

// Only a dispatcher-registered gate names the caller; ctx.user is never trusted, and two
// gates for different callers (a hand-mixed ctx) yield none, so only a grant passes.
function resolveDispatcherCaller(
  querySource: GatedIdentitySwitchSource | undefined,
  writeSource: GatedIdentitySwitchSource | undefined,
): SessionUser | undefined {
  if (querySource && writeSource && querySource.caller !== writeSource.caller) return undefined;
  return (querySource ?? writeSource)?.caller;
}

// Resolved per function: a shared ungated pair would revive a member-resolution
// ctx's deny-stubbed writeAs through its still-registered queryAs.
function gatedIdentitySwitchFields(
  callerLabel: string,
  escapeHatch: EscapeHatchDeclaration | undefined,
  ctxQueryAs: QueryAsFn | undefined,
  ctxWriteAs: WriteAsFn | undefined,
): Partial<GatedIdentitySwitch> {
  if (!ctxQueryAs && !ctxWriteAs) return {};
  const querySource = ctxQueryAs && sourceByGated.get(ctxQueryAs);
  const writeSource = ctxWriteAs && sourceByGated.get(ctxWriteAs);
  const ungatedQueryAs = ctxQueryAs && (querySource?.ungated.queryAs ?? ctxQueryAs);
  const ungatedWriteAs = ctxWriteAs && (writeSource?.ungated.writeAs ?? ctxWriteAs);
  const ungated = fallbackUngatedIdentitySwitch(callerLabel, ungatedQueryAs, ungatedWriteAs);
  const caller = resolveDispatcherCaller(querySource, writeSource);
  const report = (querySource ?? writeSource)?.report;
  const audit = report ? { reason: escapeHatch?.reason, report } : undefined;
  const gated = createGatedIdentitySwitch(
    callerLabel,
    caller,
    escapeHatch !== undefined,
    ungated,
    audit,
  );
  return {
    ...(ctxQueryAs && { queryAs: gated.queryAs }),
    ...(ctxWriteAs && { writeAs: gated.writeAs }),
  };
}

// Unlike ctx.auth.resolveActiveMembership (deny-only), a hook's own escapeHatch
// can grant dispatch.queryAsMember even when the enclosing handler has none.
function gatedMemberReaderField(
  callerLabel: string,
  escapeHatch: EscapeHatchDeclaration | undefined,
  ctxQueryAsMember: MemberReader | undefined,
): { queryAsMember?: MemberReader } {
  if (!ctxQueryAsMember) return {};
  const source = ungatedMemberReaderByGated.get(ctxQueryAsMember);
  const ungated = source?.ungated ?? ctxQueryAsMember;
  const audit = source?.audit
    ? { reason: escapeHatch?.reason, report: source.audit.report, tenantId: source.audit.tenantId }
    : undefined;
  return {
    queryAsMember: createGatedMemberReader(callerLabel, escapeHatch !== undefined, ungated, audit),
  };
}

// Re-gates ctx.dispatch.queryProjection under the hook's own escapeHatch, same
// re-gating rule as the other fields below — see withHookEscapeHatchGrant.
function gatedProjectionReaderField(
  callerLabel: string,
  escapeHatch: EscapeHatchDeclaration | undefined,
  ctxQueryProjection: ProjectionReader | undefined,
): { queryProjection?: ProjectionReader } {
  if (!ctxQueryProjection) return {};
  const source = ungatedProjectionReaderByGated.get(ctxQueryProjection);
  const ungated = source?.ungated ?? ctxQueryProjection;
  const audit = source?.report ? { reason: escapeHatch?.reason, report: source.report } : undefined;
  return {
    queryProjection: createGatedProjectionReader(
      callerLabel,
      escapeHatch !== undefined,
      ungated,
      audit,
      undefined,
      source?.caller,
    ),
  };
}

// A rebound db is a new object, so the outsideTransaction property has to be carried over; an input
// withUnsafeRawGrant passes through unchanged keeps its own.
function regatedDb(
  ctxDb: object,
  ctxDbOutsideTransaction: object | undefined,
  rawHatch: EscapeHatchDeclaration | undefined,
): object {
  const gatedDb = withUnsafeRawGrant(ctxDb, rawHatch);
  if (gatedDb !== ctxDb && ctxDbOutsideTransaction) {
    attachOutsideTransaction(gatedDb, withUnsafeRawGrant(ctxDbOutsideTransaction, rawHatch));
  }
  return gatedDb;
}

// A token session never gets raw db access back through a hook of its own.
function hookRawHatch(
  escapeHatch: EscapeHatchDeclaration | undefined,
  caller: SessionUser | undefined,
) {
  return isTokenCaller(caller) ? undefined : escapeHatchFor(escapeHatch, "unsafeRaw");
}

export function withHookEscapeHatchGrant<TContext extends object>(
  context: TContext,
  callerLabel: string,
  escapeHatch: EscapeHatchDeclaration | undefined,
): TContext {
  const dispatch = readObjectMember(context, "dispatch");
  const auth = readObjectMember(context, "auth");
  const ctxQueryAs = readFunctionMember<QueryAsFn>(dispatch, "queryAs");
  const ctxWriteAs = readFunctionMember<WriteAsFn>(dispatch, "writeAs");
  const ctxResolveActiveMembership = readFunctionMember<ResolveActiveMembershipFn>(
    auth,
    "resolveActiveMembership",
  );
  const ctxQueryAsMember = readFunctionMember<MemberReader>(dispatch, "queryAsMember");
  const ctxQueryProjection = readFunctionMember<ProjectionReader>(dispatch, "queryProjection");
  const ctxDb = readObjectMember(context, "db");
  const ctxDbOutsideTransaction = readObjectMember(ctxDb, "outsideTransaction");
  const ctxSystemDb = readObjectMember(context, "systemDb");
  const identityHatch = escapeHatchFor(escapeHatch, "systemIdentity");
  const rawHatch = hookRawHatch(
    escapeHatch,
    resolveDispatcherCaller(
      ctxQueryAs && sourceByGated.get(ctxQueryAs),
      ctxWriteAs && sourceByGated.get(ctxWriteAs),
    ),
  );
  const gateableMembers = [
    ctxQueryAs,
    ctxWriteAs,
    ctxResolveActiveMembership,
    ctxQueryAsMember,
    ctxQueryProjection,
    ctxDb,
    ctxSystemDb,
  ];
  if (gateableMembers.every((member) => !member)) return context;

  return {
    ...context,
    ...(dispatch && {
      dispatch: {
        ...dispatch,
        ...gatedIdentitySwitchFields(callerLabel, identityHatch, ctxQueryAs, ctxWriteAs),
        ...gatedMemberReaderField(callerLabel, identityHatch, ctxQueryAsMember),
        ...gatedProjectionReaderField(callerLabel, identityHatch, ctxQueryProjection),
      },
    }),
    ...(auth &&
      ctxResolveActiveMembership &&
      identityHatch === undefined && {
        auth: { ...auth, resolveActiveMembership: deniedResolveActiveMembership(callerLabel) },
      }),
    ...(ctxDb && { db: regatedDb(ctxDb, ctxDbOutsideTransaction, rawHatch) }),
    ...(ctxSystemDb && {
      systemDb: withSystemDbUnsafeRawGrant(ctxSystemDb, rawHatch, callerLabel),
    }),
  };
}

// Re-gates a hook's own ctx.dispatch.*/ctx.auth.resolveActiveMembership/ctx.db (incl. db.outsideTransaction)/ctx.systemDb instead of inheriting the handler's grant.
export function bindHookEscapeHatchGrant(
  fn: LifecycleHookFn,
  label: string,
  escapeHatch: EscapeHatchDeclaration | undefined,
): LifecycleHookFn {
  return ((payload: unknown, context: object) =>
    (fn as (payload: unknown, context: object) => unknown)(
      payload,
      withHookEscapeHatchGrant(context, label, escapeHatch),
    )) as LifecycleHookFn; // @cast-boundary engine-bridge — LifecycleHookFn union, same (payload, context) shape at runtime
}
