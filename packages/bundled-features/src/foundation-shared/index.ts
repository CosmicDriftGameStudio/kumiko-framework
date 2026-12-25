// Public API of foundation-shared — utilities consumed by the per-tenant
// Foundation packages (ai-foundation, mail-foundation, file-foundation).

export { buildInfoEnvSchema } from "./build-info-env.ts";
export { requireDefined, requireNonEmpty, requireSecretSet } from "./config-helpers.ts";
export {
  BOOTSTRAP_ADMIN_EMAIL_ENV,
  bootstrapAdminEnvSchema,
  demoAdminEnvSchema,
  RELEASE_PROBE_EMAIL_ENV,
  RELEASE_PROBE_PASSWORD_ENV,
  releaseProbeEnvSchema,
} from "./demo-admin-env.ts";
export { isHostAllowlisted, readHostAllowlistFromEnv } from "./host-allowlist.ts";
export { sanitizeMailDisplayName } from "./mail-display-name.ts";
export {
  BlockedHostError,
  HostResolutionError,
  MAIL_ALLOWED_PRIVATE_HOSTS_ENV_VAR,
  type MailConnectTarget,
  type MailHostGuardOptions,
  mailAllowedPrivateHostsEnvSchema,
  readAllowedPrivateMailHostsFromEnv,
  resolveMailConnectTarget,
} from "./mail-host-policy.ts";
