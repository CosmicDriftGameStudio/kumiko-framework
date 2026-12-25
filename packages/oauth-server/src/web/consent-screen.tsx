// @runtime client
import {
  AuthCard,
  AuthShellProvider,
  SessionContext,
  TenantSwitcher,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import {
  useMutation,
  useNav,
  useOptionalCurrentUser,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Icon, Stack } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useContext, useId } from "react";
import { CONSENT_SCREEN_ID, OauthHandlers, OauthQueries } from "../constants.ts";
import type { ConsentContext } from "../handlers/consent-context.query.ts";
import {
  configureConsentScreen,
  consentScreenConfig,
  followRedirect,
  isConsentLocation,
  queryKeepingEveryResource,
  requestFromSearch,
} from "./consent-request.ts";
import {
  failureTextKey,
  mayItemsOf,
  type ResolvedConsentTexts,
  refusalTextKey,
  resolveConsentTexts,
} from "./consent-texts.ts";

const TENANT_ME_QUERY = "tenant:query:me";
// The sign-in card is sized for two fields; the permission sentences need a little more room.
const CARD_WIDTH = "max-w-md";

type RedirectResult = { readonly redirectTo: string };
type ReadyContext = Extract<ConsentContext, { kind: "ready" }>;
type TenantMe = { readonly id: string; readonly name: string } | null;

export type { ConsentScreenOptions } from "./consent-request.ts";
export { configureConsentScreen };

/** Shows the consent page in the frame of the sign-in pages, without the app's navigation around it.
 *  Mount it inside the auth gate: without a signed-in user it passes through, so the login comes first. */
export function ConsentGate({ children }: { readonly children: ReactNode }): ReactNode {
  const user = useOptionalCurrentUser();
  const { pathname, search } = window.location;
  if (user == null || !isConsentLocation(pathname, search, CONSENT_SCREEN_ID)) return children;
  return (
    <ConsentRequestView
      request={requestFromSearch(queryKeepingEveryResource(new URLSearchParams(search)))}
    />
  );
}

const insideAppFrame = (card: ReactNode): ReactNode => (
  <div className="flex justify-center px-4 py-6">{card}</div>
);

/** Reached only when the gate does not apply (mounted before the auth gate, or a URL without a request). The
 *  app frame is already there, so the card must not bring the full-page shell a second time. */
export function ConsentScreen(): ReactNode {
  const nav = useNav();
  return (
    <AuthShellProvider shell={insideAppFrame}>
      <ConsentRequestView request={requestFromSearch(nav.searchParams)} />
    </AuthShellProvider>
  );
}

function ConsentRequestView({ request }: { readonly request: Record<string, string> }): ReactNode {
  const { Banner, Button } = usePrimitives();
  const t = useTranslation();
  const context = useQuery<ConsentContext>(OauthQueries.consentContext, request);
  const tenant = useQuery<TenantMe>(TENANT_ME_QUERY, {});
  // An answered `null` also has no data and no error, so only `loading` tells the two apart.
  const isTenantPending = tenant.data === null && tenant.error === null && tenant.loading;
  const loadingCard = (
    <AuthCard className={CARD_WIDTH} title={t("oauth-server.consent.pageTitle")}>
      <Banner variant="loading">{t("oauth-server.consent.loading")}</Banner>
    </AuthCard>
  );

  if (context.data === null && context.error === null) return loadingCard;
  if (context.data === null && context.error !== null && isTemporaryFailure(context.error)) {
    return (
      <AuthCard className={CARD_WIDTH} title={t("oauth-server.consent.pageTitle")}>
        <Banner variant="error">{t("oauth-server.consent.unavailable")}</Banner>
        <Button
          width="full"
          loading={context.loading}
          disabled={context.loading}
          onClick={() => void context.refetch()}
        >
          {t("oauth-server.consent.retry")}
        </Button>
      </AuthCard>
    );
  }
  if (context.data === null || context.data.kind === "rejected") {
    return (
      <AuthCard className={CARD_WIDTH} title={t("oauth-server.consent.pageTitle")}>
        <Banner variant="error">{t("oauth-server.consent.rejected")}</Banner>
      </AuthCard>
    );
  }
  if (isTenantPending) return loadingCard;
  return <ConsentDecisionView request={request} ready={context.data} tenant={tenant.data} />;
}

function ConsentDecisionView({
  request,
  ready,
  tenant,
}: {
  readonly request: Record<string, string>;
  readonly ready: ReadyContext;
  /** `null` when the account's name could not be loaded: nothing can be connected then. */
  readonly tenant: TenantMe;
}): ReactNode {
  const texts = resolveConsentTexts(consentScreenConfig().texts);
  const redirect = consentScreenConfig().redirect ?? followRedirect;
  const { Banner } = usePrimitives();
  const t = useTranslation();
  const user = useOptionalCurrentUser();
  const grant = useMutation<RedirectResult>(OauthHandlers.consentGrant);
  const deny = useMutation<RedirectResult>(OauthHandlers.consentDeny);
  const isLocal = ready.isLoopbackOnly;
  // A program on this computer has no sender anyone can vouch for, so no name or host is shown.
  const client = isLocal ? t("oauth-server.consent.localClient") : ready.clientLabel;
  // A label from the app's own `clientLabels` differs from the host: that name is vetted, the one the client sends is not.
  const isNameUnverified = ready.clientLabel === ready.clientHost;
  const durationText = (days: number): string => {
    if (days === 1) return t("oauth-server.consent.duration.day");
    if (days === 365) return t("oauth-server.consent.duration.year");
    return t("oauth-server.consent.duration.days", { count: days });
  };
  const itemParams = {
    client,
    idle: durationText(ready.refreshIdleDays),
    max: durationText(ready.connectionMaxDays),
  };
  const mayItems = mayItemsOf(texts, ready.scopes);
  const busy = grant.pending || deny.pending;
  const failure = grant.error ?? deny.error;

  const decide = async (accept: boolean): Promise<void> => {
    const result = accept ? await connect() : await deny.mutate(request);
    if (result?.isSuccess) redirect(result.data.redirectTo);
  };
  // Name and id from one answer: what the page shows is what it sends.
  const connect = async () =>
    tenant === null
      ? undefined
      : grant.mutate({ ...request, shownUserId: user?.id ?? "", shownTenantId: tenant.id });

  return (
    <AuthCard
      className={CARD_WIDTH}
      title={t(isLocal ? texts.loopbackHeading : texts.heading, { client })}
      subtitle={
        tenant === null
          ? undefined
          : t("oauth-server.consent.account", {
              name: user?.displayName ?? "",
              tenant: tenant.name,
            })
      }
    >
      <AccountSwitch />
      <SenderLines ready={ready} isLocal={isLocal} isNameUnverified={isNameUnverified} />
      <PermissionList
        title={t("oauth-server.consent.mayTitle", { client })}
        items={mayItems.map((item) => t(item, itemParams))}
        icon="check"
      />
      <PermissionList
        title={t("oauth-server.consent.mayNotTitle", { client })}
        items={texts.mayNot.map((item) => t(item, { client }))}
        icon="x"
      />
      {tenant === null && ready.refusal === undefined ? (
        <Banner variant="error">{t("oauth-server.consent.accountUnavailable")}</Banner>
      ) : null}
      {ready.refusal === undefined ? null : (
        <Banner variant="error">{t(refusalTextKey(ready.refusal))}</Banner>
      )}
      <ClosingNotes
        texts={texts}
        client={client}
        failureKey={failure === null ? undefined : failureTextKey(failure.i18nKey)}
      />
      <DecisionButtons
        connecting={grant.pending}
        busy={busy}
        connectDisabled={tenant === null}
        onConnect={ready.refusal === undefined ? () => decide(true) : undefined}
        onCancel={() => decide(false)}
      />
    </AuthCard>
  );
}

// No answer (status 0), a rate limit or a server error says nothing about the request itself, so it
// must not read as a refusal. Any other 4xx will fail the same way again.
function isTemporaryFailure({ httpStatus }: { readonly httpStatus: number }): boolean {
  return httpStatus === 0 || httpStatus === 429 || httpStatus >= 500;
}

// The grant binds the tenant of the session, and without the app around it this page is the only place to
// change it. Switching reloads the page, the request stays in the URL.
function AccountSwitch(): ReactNode {
  const session = useContext(SessionContext);
  if (session === undefined || session.tenants.length <= 1) return null;
  return (
    <div>
      <TenantSwitcher />
    </div>
  );
}

function SenderLines({
  ready,
  isLocal,
  isNameUnverified,
}: {
  readonly ready: ReadyContext;
  readonly isLocal: boolean;
  readonly isNameUnverified: boolean;
}): ReactNode {
  const { Banner, Text } = usePrimitives();
  const t = useTranslation();
  return (
    <>
      {isLocal ? (
        <Banner variant="warning">{t("oauth-server.consent.loopbackWarning")}</Banner>
      ) : null}
      <Stack gap="sm">
        <Text variant="small">
          {t("oauth-server.consent.sender", {
            host: isLocal ? t("oauth-server.consent.localSender") : ready.clientHost,
          })}
        </Text>
        {!isLocal && ready.clientHost === ready.redirectHost ? null : (
          <Text variant="small">
            {t("oauth-server.consent.redirectHost", {
              host: isLocal ? t("oauth-server.consent.localTarget") : ready.redirectHost,
            })}
          </Text>
        )}
        {!isLocal && isNameUnverified ? (
          <Text variant="small">
            {t("oauth-server.consent.calledItself")} <bdi>{ready.clientName}</bdi>
          </Text>
        ) : null}
      </Stack>
    </>
  );
}

function PermissionList({
  title,
  items,
  icon,
}: {
  readonly title: string;
  readonly items: readonly string[];
  readonly icon: "check" | "x";
}): ReactNode {
  const titleId = useId();
  return (
    <Stack gap="sm">
      <h2 id={titleId} className="font-medium text-sm">
        {title}
      </h2>
      <ul aria-labelledby={titleId} className="space-y-2">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-sm">
            <Icon name={icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </Stack>
  );
}

function ClosingNotes({
  texts,
  client,
  failureKey,
}: {
  readonly texts: ResolvedConsentTexts;
  readonly client: string;
  readonly failureKey: string | undefined;
}): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  return (
    <>
      {texts.notice === undefined ? null : (
        <Banner variant="hint">{t(texts.notice, { client })}</Banner>
      )}
      <Stack gap="sm">
        {[...texts.notes, texts.disconnect].map((item) => (
          <p key={item} className="text-sm">
            {t(item, { client })}
          </p>
        ))}
      </Stack>
      {failureKey === undefined ? null : <Banner variant="error">{t(failureKey)}</Banner>}
    </>
  );
}

function DecisionButtons({
  connecting,
  busy,
  connectDisabled,
  onConnect,
  onCancel,
}: {
  readonly connecting: boolean;
  readonly busy: boolean;
  readonly connectDisabled: boolean;
  /** Absent when connecting cannot succeed: only cancelling is left. */
  readonly onConnect: (() => void) | undefined;
  readonly onCancel: () => void;
}): ReactNode {
  const { Button } = usePrimitives();
  const t = useTranslation();
  return (
    <Stack gap="sm">
      {onConnect === undefined ? null : (
        <Button
          width="full"
          loading={connecting}
          disabled={busy || connectDisabled}
          onClick={onConnect}
        >
          {t("oauth-server.consent.connect")}
        </Button>
      )}
      <Button variant="secondary" width="full" disabled={busy} onClick={onCancel}>
        {t("oauth-server.consent.cancel")}
      </Button>
    </Stack>
  );
}
