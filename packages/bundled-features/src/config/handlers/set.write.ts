import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  configuredPiiSubjectKms,
  encryptPiiValueForSubject,
  type KmsContext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { createEventStoreExecutor, scopeTenantDbToTenant } from "@cosmicdrift/kumiko-framework/db";
import {
  ConfigScopes,
  defineWriteHandler,
  isEncryptedAtRest,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, isKumikoError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { requireConfigEncryption, requireConfigResolver } from "../feature.ts";
import { MASKED } from "../read-redaction.ts";
import { configValueEntity, configValuesTable } from "../table.ts";
import {
  findConfigRow,
  prepareConfigWrite,
  resolvePiiSubject,
  validateBounds,
  validateExtensionPlugin,
  validateFormat,
  validatePattern,
  validateScope,
  validateType,
} from "../write-helpers.ts";

const CONFIG_SET_LOCK_NAMESPACE = 0x63_66_67_73; // 'cfgs'

const scopeEnum = z.enum([ConfigScopes.system, ConfigScopes.tenant, ConfigScopes.user]);

const executor = createEventStoreExecutor(configValuesTable, configValueEntity, {
  entityName: "config-value",
});

export const setWrite = defineWriteHandler({
  name: "set",
  agent: { risk: "high" },
  description:
    "Stores a config value for one key at the requested scope (user, tenant or system) after type, bounds, pattern and the key's own validator, encrypting it when the key declares that; use it to change a setting.",
  schema: z.object({
    key: z.string(),
    value: z.union([z.string(), z.number(), z.boolean()]),
    scope: scopeEnum.optional(),
  }),
  // Per-key access enforcement lives inside the handler via checkWriteAccess.
  access: {
    openToAll: {
      reason:
        "any signed-in user may call set; prepareConfigWrite enforces the per-key " +
        "write access rule before any value is stored",
    },
  },
  systemScope: true,
  handler: async (event, ctx) => {
    const db = ctx.systemDb.assertTenantMatch(event.user.tenantId);

    const prep = prepareConfigWrite({
      registry: ctx.registry,
      user: event.user,
      key: event.payload.key,
      scope: event.payload.scope,
    });
    if (!prep.ok) return prep.failure;
    const { keyDef, scope, tenantId, userId } = prep;

    const scopeError = validateScope(scope, keyDef.scope, event.payload.key);
    if (scopeError) return writeFailure(scopeError);

    // A piiEncrypted key can never be defined with scope="system" (boot-
    // rejected), but an admin override write can still target scope=
    // "system" for a tenant/user-scoped key (validateScope allows any
    // requestedScope <= definedScope) — system-row has no subject.
    const piiScope = keyDef.piiEncrypted && scope !== ConfigScopes.system ? scope : undefined;
    if (keyDef.piiEncrypted && piiScope === undefined) {
      return unprocessable("invalid_scope", "config.errors.invalidScope", {
        key: event.payload.key,
        definedScope: keyDef.scope,
        requestedScope: scope,
      });
    }

    const typeError = validateType(event.payload.value, keyDef);
    if (typeError) return writeFailure(typeError);

    const pluginError = validateExtensionPlugin(
      ctx.registry,
      event.payload.key,
      event.payload.value,
      keyDef,
    );
    if (pluginError) return writeFailure(pluginError);

    // Bounds enforcement: hard-reject (not silent-clamp). A caller that
    // sends 9999 for a bounds.max=1000 key should see a 422 and fix their
    // input — silent clamping would make `get` return a different value
    // than what was sent, which is a UX trap with no upside.
    const boundsError = validateBounds(event.payload.value, keyDef);
    if (boundsError) return writeFailure(boundsError);

    const patternError = validatePattern(event.payload.value, keyDef);
    if (patternError) return writeFailure(patternError);

    const formatError = validateFormat(event.payload.value, keyDef);
    if (formatError) return writeFailure(formatError);

    if (keyDef.validate) {
      const validateDb = scopeTenantDbToTenant(db, tenantId);
      try {
        await keyDef.validate(event.payload.value, {
          key: event.payload.key,
          scope,
          tenantId,
          userId,
          db: validateDb,
          readCascade: (qualifiedKey) => {
            const cascadeKeyDef = ctx.registry.getConfigKey(qualifiedKey);
            if (!cascadeKeyDef) {
              throw new InternalError({
                message: `[config:write:set] readCascade: unknown config key "${qualifiedKey}"`,
              });
            }
            // Validators are free to echo values into error details; plaintext of a stored
            // secret or PII key must never reach the writing admin that way.
            if (isEncryptedAtRest(cascadeKeyDef) || cascadeKeyDef.piiEncrypted) {
              throw new InternalError({
                message: `[config:write:set] readCascade: key "${qualifiedKey}" is encrypted and cannot be read by a validator`,
              });
            }
            return requireConfigResolver(ctx, "config:write:set").getCascade(
              qualifiedKey,
              cascadeKeyDef,
              tenantId,
              event.user.id,
              validateDb,
              ctx.services.secrets,
            );
          },
        });
      } catch (error) {
        if (isKumikoError(error)) return writeFailure(error);
        throw error;
      }
    }

    // The batch idempotency cache stores this result and only masks entity
    // writeOnly fields, so an at-rest-encrypted value must not be echoed.
    const echoedValue = isEncryptedAtRest(keyDef) ? MASKED : event.payload.value;

    // backing="secrets": persist into the secrets store (system tenant, own
    // envelope encryption + audit) instead of config_values. Same JSON
    // serialization as a config row so the read path round-trips via
    // deserializeValue. system-scope is guaranteed by the boot-guard.
    if (keyDef.backing === "secrets") {
      if (!ctx.services.secrets) {
        throw new InternalError({
          message:
            `[config:write:set] key "${event.payload.key}" declares backing="secrets" but ` +
            `ctx.services.secrets is not wired — provide extraContext.secrets (and a MasterKeyProvider).`,
        });
      }
      await ctx.services.secrets.set(
        SYSTEM_TENANT_ID,
        event.payload.key,
        JSON.stringify(event.payload.value),
        {
          updatedBy: event.user.id,
        },
      );
      return {
        isSuccess: true,
        data: { key: event.payload.key, value: echoedValue, scope },
      };
    }

    let serialized = JSON.stringify(event.payload.value);
    if (keyDef.encrypted) {
      const cipher = requireConfigEncryption(ctx, "config:write:set");
      serialized = await cipher.encrypt(serialized, { tenantId });
    } else if (piiScope !== undefined) {
      const kms = configuredPiiSubjectKms();
      if (!kms) {
        throw new InternalError({
          message:
            `[config:write:set] key "${event.payload.key}" declares piiEncrypted=true but no ` +
            `PII subject-KMS is configured — pass one via runProdApp({ kms }) / ` +
            `configurePiiSubjectKms(adapter) at boot.`,
        });
      }
      const subject = resolvePiiSubject(piiScope, tenantId, userId);
      const kmsCtx: KmsContext = {
        requestId: requestContext.get()?.requestId ?? "config:write:set",
        tenantId,
        userId: String(event.user.id),
      };
      serialized = await encryptPiiValueForSubject(
        kms,
        subject,
        serialized,
        kmsCtx,
        event.payload.key,
      );
    }

    // The unique index does not cover a NULL userId, so serialise find-then-create per row identity.
    await db.advisoryXactLock(
      CONFIG_SET_LOCK_NAMESPACE,
      `${event.payload.key}|${tenantId}|${userId ?? ""}`,
    );

    const existing = await findConfigRow(db, event.payload.key, tenantId, userId);

    if (existing) {
      // skipOptimisticLock: config is single-writer operator state, not a
      // collaboratively-edited aggregate — last-write-wins is the intended
      // semantics. More importantly, the optimistic check compares the
      // PROJECTION version (existing.version) against the event-stream
      // version; if those drift (a migration/seed that wrote the read-row
      // outside the normal event flow — e.g. the Stripe config cut-over),
      // every save would version-conflict forever. Appending at the real
      // stream version resyncs the projection and self-heals the drift.
      const result = await executor.update(
        {
          id: existing.id,
          version: existing.version,
          changes: { value: serialized },
        },
        event.user,
        db,
        // The row's own stream, not the operator's: the key rotation writes there and has to notice this write.
        { skipOptimisticLock: true, streamTenantId: tenantId },
      );
      if (!result.isSuccess) return result;
    } else {
      const result = await executor.create(
        {
          key: event.payload.key,
          value: serialized,
          tenantId,
          userId,
        },
        event.user,
        db,
        { streamTenantId: tenantId },
      );
      if (!result.isSuccess) return result;
    }

    return {
      isSuccess: true,
      data: { key: event.payload.key, value: echoedValue, scope },
    };
  },
});
