import * as z from "zod";

const SEED_PASSWORD_MIN_LENGTH = 16;

function seedPassword(description: string, minLength = SEED_PASSWORD_MIN_LENGTH) {
  return z
    .string()
    .min(minLength)
    .optional()
    .describe(`${description} Generate with: openssl rand -hex 24`)
    .meta({ kumiko: { pulumi: { generator: "openssl rand -hex 24", secret: true } } });
}

/** Logins seeded on first boot: the demo tenant admin and the SystemAdmin.
 *  The emails are required so a deploy never seeds an account nobody can
 *  reach; a missing password skips that seed. An app with other rules
 *  overrides single keys by spreading `.shape` before its own fields. */
export const demoAdminEnvSchema = z.object({
  DEMO_ADMIN_EMAIL: z.email().describe("Login of the demo tenant admin seeded on first boot."),
  DEMO_ADMIN_PASSWORD: seedPassword("Password of the seeded demo tenant admin."),
  DEMO_SYSADMIN_EMAIL: z.email().describe("Login of the SystemAdmin seeded on first boot."),
  DEMO_SYSADMIN_PASSWORD: seedPassword("Password of the seeded SystemAdmin."),
  DEMO_TENANT_ID: z.uuid().optional().describe("Id of the seeded demo tenant. Default: generated."),
});

export const BOOTSTRAP_ADMIN_EMAIL_ENV = "KUMIKO_BOOTSTRAP_ADMIN_EMAIL";

export const bootstrapAdminEnvSchema = z.object({
  [BOOTSTRAP_ADMIN_EMAIL_ENV]: z
    .email()
    .optional()
    .describe(
      "Login of the person who created the app; the first start makes it the admin without a password, set via password reset.",
    ),
});

export const RELEASE_PROBE_EMAIL_ENV = "KUMIKO_RELEASE_PROBE_EMAIL";
export const RELEASE_PROBE_PASSWORD_ENV = "KUMIKO_RELEASE_PROBE_PASSWORD";

export const releaseProbeEnvSchema = z.object({
  [RELEASE_PROBE_EMAIL_ENV]: z
    .email()
    .optional()
    .describe("Login of the account a post-deploy check signs in with; set with its password."),
  [RELEASE_PROBE_PASSWORD_ENV]: seedPassword("Password of the release probe account.", 32),
});
