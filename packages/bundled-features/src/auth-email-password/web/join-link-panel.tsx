// The team screen above the member list: who is waiting, then the one link for everyone.

import {
  type ExtensionSectionProps,
  prependBasePath,
  useBasePath,
  useDispatcher,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { Stack } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useState } from "react";
import type { JoinLinkData } from "../../auth-join-link/index.ts";
import {
  inviteRoleNameKey,
  isExplainedInviteRole,
  useDispatchedWrites,
} from "../../shared/web/index.ts";
import { type AuthPath, DEFAULT_AUTH_PATHS } from "./auth-paths.ts";
import { AuthHandlers, AuthQueries } from "./constants.ts";

type Confirm = "renew" | "disable";

export function makeJoinLinkPanel(
  joinPath: AuthPath = DEFAULT_AUTH_PATHS.join,
): (props: ExtensionSectionProps) => ReactNode {
  return () => <JoinLinkPanel joinPath={joinPath} />;
}

function JoinLinkPanel({ joinPath }: { readonly joinPath: AuthPath }): ReactNode {
  const t = useTranslation();
  const { Card, Button, Input, Field, Text, Banner, Dialog, CopyButton, ShareButton } =
    usePrimitives();
  const basePath = useBasePath();
  const locale = useLocale().locale();
  const { data, error, refetch } = useQuery<JoinLinkData>(AuthQueries.joinLink, {}, { live: true });
  const dispatcher = useDispatcher();
  const { busy, errorKey, setErrorKey, writeOk, apply } = useDispatchedWrites(refetch);
  const [chosenRole, setRole] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (error !== null) return <Banner variant="error">{t(error.i18nKey)}</Banner>;
  if (data === null) return null;

  const write = (type: string, payload: Record<string, unknown>): Promise<void> => {
    setNotice(null);
    return apply(() => writeOk(type, payload));
  };
  const admit = (id: string, name: string): Promise<void> => {
    setNotice(null);
    return apply(async () => {
      const result = await dispatcher.write<{ readonly kind: "invited" | "already-member" }>(
        AuthHandlers.joinRequestAdmit,
        { id },
      );
      if (!result.isSuccess) {
        setErrorKey(result.error.i18nKey);
        return false;
      }
      const key = result.data.kind === "invited" ? "admitted" : "alreadyMember";
      setNotice(t(`auth.joinLink.${key}`, { name }));
      return true;
    });
  };

  const path = typeof joinPath === "function" ? joinPath(locale) : joinPath;
  const url = data.link
    ? `${window.location.origin}${prependBasePath(path, basePath)}?token=${encodeURIComponent(data.link.token)}`
    : null;
  const roleName = (role: string): string => {
    const key = inviteRoleNameKey(role);
    const name = t(key);
    return name === key ? role : name;
  };
  const role = data.link?.role ?? chosenRole ?? data.roles[0] ?? "";
  const chooseRole = (value: string): void => {
    setRole(value);
    // The shared link stays; only what it hands out changes.
    if (data.link) void write(AuthHandlers.joinLinkCreate, { role: value });
  };

  return (
    <Stack gap="md">
      {errorKey !== null && <Banner variant="error">{t(errorKey)}</Banner>}
      {notice !== null && <Banner variant="ok">{notice}</Banner>}
      {data.requests.length > 0 && (
        <Card slots={{ title: t("auth.joinLink.requests") }} testId="join-requests">
          <ul className="divide-y">
            {data.requests.map((request) => (
              <li
                key={request.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{request.name}</div>
                  <div className="truncate text-sm text-muted-foreground">{request.email}</div>
                </div>
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => admit(request.id, request.name)}>
                    {t("auth.joinLink.admit")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => write(AuthHandlers.joinRequestDecline, { id: request.id })}
                  >
                    {t("auth.joinLink.decline")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card slots={{ title: t("auth.joinLink.title") }} testId="join-link">
        <Stack gap="sm">
          <Text variant="muted">{t("auth.joinLink.hint")}</Text>
          {data.roles.length > 1 ? (
            <Field id="join-link-role" label={t("auth.joinLink.role")}>
              <Input
                kind="select"
                id="join-link-role"
                name="join-link-role"
                value={role}
                onChange={chooseRole}
                disabled={busy}
                options={data.roles.map((value) => ({ value, label: roleName(value) }))}
              />
            </Field>
          ) : (
            <Text variant="small">{t("auth.joinLink.roleIs", { role: roleName(role) })}</Text>
          )}
          {isExplainedInviteRole(role) && (
            <Text variant="small">{t(`tenant.members.roleHint.${role}`)}</Text>
          )}
          {url === null ? (
            <div className="flex">
              <Button disabled={busy} onClick={() => write(AuthHandlers.joinLinkCreate, { role })}>
                {t("auth.joinLink.create")}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2 sm:flex-row">
                <CopyButton
                  text={url}
                  label={t("auth.joinLink.copy")}
                  copiedLabel={t("auth.joinLink.copied")}
                />
                <ShareButton
                  target="whatsapp"
                  variant="secondary"
                  text={t("auth.joinLink.shareText", { url })}
                  label={t("auth.joinLink.whatsapp")}
                />
              </div>
              <div className="min-w-0 truncate text-sm text-muted-foreground">{url}</div>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setConfirm("renew")}>
                  {t("auth.joinLink.renew")}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirm("disable")}>
                  {t("auth.joinLink.disable")}
                </Button>
              </div>
            </>
          )}
        </Stack>
      </Card>
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t(confirm === "disable" ? "auth.joinLink.disable" : "auth.joinLink.renew")}
        description={t("auth.joinLink.oldStops")}
        confirmLabel={t(confirm === "disable" ? "auth.joinLink.disable" : "auth.joinLink.renew")}
        onConfirm={async () => {
          await write(
            confirm === "disable" ? AuthHandlers.joinLinkDisable : AuthHandlers.joinLinkCreate,
            {},
          );
          setConfirm(null);
        }}
      />
    </Stack>
  );
}
