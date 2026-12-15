import { randomUUID } from "node:crypto";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  createSystemUser,
  type SessionUser,
  type TenantId,
  tenantChannel,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-framework/utils";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { SeedBundledApi } from "./bundled-injection.ts";
import {
  type BoundApi,
  type SeedAdminIdentity,
  type SeededCredentials,
  type SeededTenant,
  type SeedTenantOptions,
  splitSeedRoles,
  withSession,
} from "./seed-types.ts";

export type {
  BoundApi,
  SeedAdminIdentity,
  SeededCredentials,
  SeededTenant,
  SeededUser,
  SeedPart,
  SeedTenantOptions,
} from "./seed-types.ts";

export type SavedRow = { readonly id: string; readonly data: { readonly version: number } };

export type SeedWriter = (
  handlerQn: string,
  payload: unknown,
  tenantId: TenantId,
) => Promise<SavedRow>;

export type SeedReader = (
  handlerQn: string,
  payload: unknown,
  tenantId: TenantId,
) => Promise<unknown>;

export type PersistedTenant = {
  readonly id: TenantId;
  readonly key: string;
  readonly name: string;
  readonly admin: SeededCredentials;
  readonly members: readonly SeededCredentials[];
};

function bindApi(stack: TestStack, user: SessionUser): BoundApi {
  const { http } = stack;
  return {
    writeOk: (type, payload, requestId) => http.writeOk(type, payload, user, requestId),
    writeErr: (type, payload) => http.writeErr(type, payload, user),
    queryOk: (type, payload) => http.queryOk(type, payload, user),
    queryErr: (type, payload) => http.queryErr(type, payload, user),
  };
}

function lightCredentials(email?: string): SeededCredentials {
  const id = randomUUID();
  const resolvedEmail = email ?? `user-${id}@example.test`;
  return { id, email: resolvedEmail, password: `pw-${randomUUID()}` };
}

function substituteTenantId(email: string, tenantId: string): string {
  return email.replaceAll("{tenantId}", tenantId);
}

function newTenantIdentity(name: string | undefined): {
  id: TenantId;
  key: string;
  name: string;
} {
  const id: TenantId = randomUUID();
  return { id, key: `t-${id}`, name: name ?? `Test Tenant ${id.slice(0, 8)}` };
}

function isSavedRow(value: unknown): value is SavedRow {
  if (!isPlainObject(value) || typeof value["id"] !== "string") return false;
  const data = value["data"];
  return isPlainObject(data) && typeof data["version"] === "number";
}

export function unwrapWriteData(handlerQn: string, result: WriteResult): unknown {
  if (!result.isSuccess) {
    throw new Error(`seedTenant: ${handlerQn} failed: ${JSON.stringify(result.error)}`);
  }
  return result.data;
}

export function unwrapSavedRow(handlerQn: string, result: WriteResult): SavedRow {
  const data = unwrapWriteData(handlerQn, result);
  if (!isSavedRow(data)) {
    throw new Error(`seedTenant: ${handlerQn} returned no saved row`);
  }
  return data;
}

export function stackSeedWriter(stack: TestStack): SeedWriter {
  return async (handlerQn, payload, tenantId) =>
    unwrapSavedRow(
      handlerQn,
      await stack.dispatcher.write(
        handlerQn,
        payload,
        createSystemUser(tenantId, [ROLES.SystemAdmin]),
      ),
    );
}

// A write whose result is only checked for success: the member-role update answers without a row version.
export type SeedAckWriter = (
  handlerQn: string,
  payload: unknown,
  tenantId: TenantId,
) => Promise<void>;

export type SeedExistingAccess = {
  readonly read: SeedReader;
  readonly ack: SeedAckWriter;
};

type ExistingSeedUser = { readonly id: string; readonly version: number };

function isExistingSeedUser(value: unknown): value is ExistingSeedUser {
  return (
    isPlainObject(value) && typeof value["id"] === "string" && typeof value["version"] === "number"
  );
}

function membershipTenantIds(memberships: unknown): readonly unknown[] {
  if (!Array.isArray(memberships)) return [];
  return memberships.map((membership) =>
    isPlainObject(membership) ? membership["tenantId"] : undefined,
  );
}

// A second seed of the same email re-uses the user instead of failing on the unique email; the
// password is rotated because the stored hash cannot be read back, so the returned credentials
// always log in.
async function ensureExistingUserRows(
  write: SeedWriter,
  access: SeedExistingAccess,
  existing: ExistingSeedUser,
  tenantId: TenantId,
  roles: readonly string[],
  email: string,
  displayName: string | undefined,
  bundled: SeedBundledApi,
): Promise<SeededCredentials> {
  const { hashPassword, UserHandlers, TenantHandlers, TenantQueries } = bundled;
  const { globalRoles, membershipRoles } = splitSeedRoles(roles);
  const password = `pw-${randomUUID()}`;
  const updated = await write(
    UserHandlers.update,
    {
      id: existing.id,
      version: existing.version,
      changes: {
        passwordHash: await hashPassword(password),
        emailVerified: true,
        ...(displayName !== undefined ? { displayName } : {}),
      },
    },
    tenantId,
  );
  if (globalRoles.length > 0) {
    await write(
      UserHandlers.update,
      {
        id: existing.id,
        version: updated.data.version,
        changes: { roles: [...globalRoles] },
      },
      tenantId,
    );
  }
  const memberships = await access.read(
    TenantQueries.memberships,
    { userId: existing.id },
    tenantId,
  );
  const handler = membershipTenantIds(memberships).includes(tenantId)
    ? TenantHandlers.updateMemberRoles
    : TenantHandlers.addMember;
  const membershipPayload = { userId: existing.id, tenantId, roles: membershipRoles };
  if (handler === TenantHandlers.addMember) await write(handler, membershipPayload, tenantId);
  else await access.ack(handler, membershipPayload, tenantId);
  return { id: existing.id, email, password };
}

export async function persistUserRows(
  write: SeedWriter,
  tenantId: TenantId,
  roles: readonly string[],
  identity: SeedAdminIdentity,
  bundled: SeedBundledApi,
  existingAccess?: SeedExistingAccess,
): Promise<SeededCredentials> {
  const { hashPassword, UserHandlers, TenantHandlers, UserQueries } = bundled;
  const light = lightCredentials(
    identity.email !== undefined ? substituteTenantId(identity.email, tenantId) : undefined,
  );
  if (existingAccess !== undefined && identity.email !== undefined) {
    const found = await existingAccess.read(
      UserQueries.findForAuth,
      { email: light.email },
      tenantId,
    );
    if (isExistingSeedUser(found)) {
      return ensureExistingUserRows(
        write,
        existingAccess,
        found,
        tenantId,
        roles,
        light.email,
        identity.displayName,
        bundled,
      );
    }
  }
  const { globalRoles, membershipRoles } = splitSeedRoles(roles);
  const created = await write(
    UserHandlers.create,
    {
      email: light.email,
      passwordHash: await hashPassword(light.password),
      displayName: identity.displayName ?? `Seed ${light.id.slice(0, 8)}`,
      ...(globalRoles.length > 0 ? { roles: [...globalRoles] } : {}),
    },
    tenantId,
  );
  await write(
    UserHandlers.update,
    { id: created.id, version: created.data.version, changes: { emailVerified: true } },
    tenantId,
  );
  await write(
    TenantHandlers.addMember,
    { userId: created.id, tenantId, roles: membershipRoles },
    tenantId,
  );
  return { id: created.id, email: light.email, password: light.password };
}

export async function persistTenantRows(
  write: SeedWriter,
  opts: {
    readonly name?: string;
    readonly users?: number;
    readonly admin?: SeedAdminIdentity;
  },
  bundled: SeedBundledApi,
): Promise<PersistedTenant> {
  const { TenantHandlers } = bundled;
  const { id, key, name } = newTenantIdentity(opts.name);
  await write(TenantHandlers.create, { id, key, name }, id);
  const admin = await persistUserRows(write, id, [ROLES.TenantAdmin], opts.admin ?? {}, bundled);
  const members: SeededCredentials[] = [];
  for (let i = 0; i < (opts.users ?? 0); i++) {
    members.push(await persistUserRows(write, id, [ROLES.Member], {}, bundled));
  }
  return { id, key, name, admin, members };
}

function lightTenantRows(opts: SeedTenantOptions): PersistedTenant {
  const identity = newTenantIdentity(opts.name);
  const members = Array.from({ length: opts.users ?? 0 }, () => lightCredentials());
  const adminEmail =
    opts.admin?.email !== undefined ? substituteTenantId(opts.admin.email, identity.id) : undefined;
  return { ...identity, admin: lightCredentials(adminEmail), members };
}

export type InProcessSeededTenant = SeededTenant & {
  // Stops this tenant's events from landing in the stack's `events.sse`.
  readonly unsubscribeSse: () => void;
};

function stackSeedExistingAccess(stack: TestStack): SeedExistingAccess {
  return {
    read: (handlerQn, payload, tenantId) =>
      stack.dispatcher.query(handlerQn, payload, createSystemUser(tenantId)),
    ack: async (handlerQn, payload, tenantId) => {
      unwrapWriteData(
        handlerQn,
        await stack.dispatcher.write(
          handlerQn,
          payload,
          createSystemUser(tenantId, [ROLES.SystemAdmin]),
        ),
      );
    },
  };
}

export async function seedTenant(
  stack: TestStack,
  opts: SeedTenantOptions,
  bundled: SeedBundledApi,
): Promise<InProcessSeededTenant> {
  const write = stackSeedWriter(stack);
  const existingAccess = stackSeedExistingAccess(stack);
  const persist = opts.persist === true;
  const rows = persist ? await persistTenantRows(write, opts, bundled) : lightTenantRows(opts);
  const { id } = rows;

  // setupTestStack subscribes events.sse only to test tenant 1; a seeded tenant has a fresh random id.
  const channel = tenantChannel(id);
  const sseClientId = stack.sseBroker.addClient(
    channel,
    (event) => stack.events.sse.push(event),
    () => {},
  );

  const admin = withSession(rows.admin, id, [ROLES.TenantAdmin]);
  const tenant: InProcessSeededTenant = {
    id,
    key: rows.key,
    name: rows.name,
    admin,
    members: rows.members.map((member) => withSession(member, id, [ROLES.Member])),
    addUser: async (roles = [ROLES.Member], identity = {}) =>
      withSession(
        persist
          ? await persistUserRows(write, id, roles, identity, bundled, existingAccess)
          : lightCredentials(
              identity.email !== undefined ? substituteTenantId(identity.email, id) : undefined,
            ),
        id,
        roles,
      ),
    unsubscribeSse: () => stack.sseBroker.removeClient(channel, sseClientId),
    api: bindApi(stack, admin.session),
    apiAs: (user) => bindApi(stack, user.session),
  };

  for (const part of opts.with ?? []) await part({ tenant });
  return tenant;
}
