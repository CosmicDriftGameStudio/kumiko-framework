import {
  access,
  createSystemUser,
  defineFeature,
  EXT_USER_DATA,
  type FeatureDefinition,
  QnTypes,
  qn,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import {
  AUTH_JOIN_LINK_FEATURE,
  assertSignedTokenSecretsLongEnough,
  nameWithoutAutolinks,
} from "../auth-email-password/index.ts";
import { inAppTarget } from "../channel-in-app/index.ts";
import {
  collectErasureFailure,
  createMailLocaleTemplates,
  decryptStoredPii,
  mailParagraph,
  throwIfErasureFailed,
} from "../shared/index.ts";
import { MEMBERS_SCREEN_ID } from "../tenant/index.ts";
import { resolveVerifiedUserEmail } from "../user/index.ts";
import { assertInviteIsMounted } from "./boot-check.ts";
import { createJoinInfoQuery } from "./handlers/join-info.query.ts";
import { createJoinLinkQuery } from "./handlers/join-link.query.ts";
import { createJoinLinkCreateHandler } from "./handlers/join-link-create.write.ts";
import { createJoinLinkDisableHandler } from "./handlers/join-link-disable.write.ts";
import { createJoinRequestHandler } from "./handlers/join-request.write.ts";
import { createJoinRequestAdmitHandler } from "./handlers/join-request-admit.write.ts";
import { createJoinRequestDeclineHandler } from "./handlers/join-request-decline.write.ts";
import {
  joinLinkEntity,
  joinRequestEntity,
  joinRequestExecutor,
  joinRequestsTable,
  READ_REASON,
} from "./join-link.ts";

const NOTIFICATION_TYPE = qn(AUTH_JOIN_LINK_FEATURE, QnTypes.notify, "join-request-received");

const noticeTemplates = createMailLocaleTemplates({
  kinds: ["joinRequest"],
  notificationTypes: { joinRequest: NOTIFICATION_TYPE },
  subjectKey: () => "auth.mail.joinRequest.subject",
  bodyFor: (_kind, locale) =>
    mailParagraph(mailT(locale, "auth.mail.joinRequest.intro", { name: "{name}" })) +
    mailParagraph(mailT(locale, "auth.mail.joinRequest.action")),
});

export type JoinLinkOptions = {
  /** Signs the link; the database holds no secret, so the team screen can show it again. */
  readonly hmacSecret: string;
};

/** One open invite link per tenant: whoever opens it asks to join, an administrator decides.
 *  A feature of its own because the anonymous request names its tenant in the link, which takes
 *  r.systemScope(), and that must not widen to the sign-in handlers. Needs the `invite` option of
 *  auth-email-password, which mails the invitation an administrator's "let in" issues; its role rules
 *  (`canAssignRole`, `additionalAssignableRoles`) apply to the link too. */
export function createAuthJoinLinkFeature(opts: JoinLinkOptions): FeatureDefinition {
  assertSignedTokenSecretsLongEnough({ joinLink: opts });
  const secret = opts.hmacSecret;

  return defineFeature(AUTH_JOIN_LINK_FEATURE, (r) => {
    r.describe(
      "One open invite link per company: whoever opens it asks to join with a name and an email address, and an administrator lets them in, which issues an ordinary invitation. Mount it together with the `invite` option of `auth-email-password`, and for the panel on the team screen set `joinLink` on the tenant feature if the app mounts that itself.",
    );
    r.requires({ features: ["auth-email-password", "tenant"] });
    r.systemScope();
    // Only the server knows whether mail is set up; schema tooling and CI compose without it.
    r.startCheck(({ features }) => assertInviteIsMounted(features));

    r.entity(joinLinkEntity);
    r.entity(joinRequestEntity);

    r.queryHandler(createJoinInfoQuery(secret));
    r.writeHandler(createJoinRequestHandler(secret));
    r.queryHandler(createJoinLinkQuery(secret));
    r.writeHandler(createJoinLinkCreateHandler());
    r.writeHandler(createJoinLinkDisableHandler());
    r.writeHandler(createJoinRequestAdmitHandler());
    r.writeHandler(createJoinRequestDeclineHandler());

    r.translations({
      keys: {
        "auth-join-link:notify.join-request-received.label": { en: "Request to join" },
      },
    });
    r.notification({
      // A literal: the feature parser cannot read a constant here.
      name: "join-request-received",
      catalog: {
        kind: "notice",
        category: "incoming-requests",
        channels: { email: "on" },
        timeToLiveMinutes: 7 * 24 * 60,
      },
      variables: { name: templateVariable.text({ required: true }) },
      localizedTemplate: noticeTemplates.localizedTemplate("joinRequest"),
    });

    // The anonymous request cannot address its tenant's administrators itself; this job runs inside
    // that tenant. A group joining at once sends one mail, and a request left open does not silence later days.
    r.job({
      name: "notify-join-request",
      trigger: { on: "join-request.created", where: { announces: true } },
      retries: 3,
      handler: async (_payload, ctx) => {
        const id = ctx.triggerEvent?.aggregateId;
        if (!id || !ctx.notify) return;
        const tenantId = ctx.systemUser.tenantId;
        const row = await ctx.db.fetchOne<{ readonly name: string }>(joinRequestsTable, {
          id,
          tenantId,
        });
        // Already decided before the job ran.
        if (!row) return;
        await ctx.notify(NOTIFICATION_TYPE, {
          to: { tenant: tenantId, roles: [...access.admin] },
          data: {
            name: nameWithoutAutolinks(await decryptStoredPii(row.name, "name", READ_REASON)),
            target: inAppTarget(`tenant:screen:${MEMBERS_SCREEN_ID}`),
          },
        });
      },
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "join-request",
      export: async (ctx) => {
        const email = await resolveVerifiedUserEmail(ctx, READ_REASON);
        // skip: an unverified address must not be matched against other people's requests
        if (!email) return null;
        const rows = await ctx.db.selectMany<{ readonly name: string }>(joinRequestsTable, {
          tenantId: ctx.tenantId,
          email,
        });
        if (rows.length === 0) return null;
        return {
          entity: "join-request",
          rows: await Promise.all(
            rows.map(async (row) => ({
              name: await decryptStoredPii(row.name, "name", READ_REASON),
              email,
            })),
          ),
        };
      },
      delete: async (ctx) => {
        const email = await resolveVerifiedUserEmail(ctx, READ_REASON);
        // skip: an unverified address must not be matched against other people's requests
        if (!email) return;
        const rows = await ctx.db.selectMany<{ readonly id: string }>(joinRequestsTable, {
          tenantId: ctx.tenantId,
          email,
        });
        const failures: string[] = [];
        for (const { id } of rows) {
          const forgotten = await joinRequestExecutor.forget(
            { id },
            createSystemUser(ctx.tenantId),
            ctx.db,
          );
          collectErasureFailure(forgotten, "join-request", id, failures);
        }
        throwIfErasureFailed(failures);
      },
    });
  });
}
