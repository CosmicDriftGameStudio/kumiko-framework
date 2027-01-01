// The public page behind the open invite link: name and email, one button. It says what
// happens next and nothing about who is already there.

import {
  useDispatcher,
  useOnKeyChange,
  usePrimitives,
  useQuery,
  useSubmit,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import { type CurrentUserProfile, fetchCurrentUser } from "./auth-client.ts";
import { AuthCard, AuthNotice, useUrlToken } from "./auth-form-primitives.tsx";
import { AuthErrors, AuthHandlers, AuthQueries } from "./constants.ts";
import { LinkUnusable } from "./link-unusable.tsx";

export function JoinScreen({ loginHref = "/login" }: { readonly loginHref?: string }): ReactNode {
  const t = useTranslation();
  const token = useUrlToken();
  const { Form, Field, Input, Button } = usePrimitives();
  const dispatcher = useDispatcher();
  const info = useQuery<{ readonly companyName: string }>(
    AuthQueries.joinInfo,
    { token },
    { enabled: token !== "" },
  );
  const [me, setMe] = useState<CurrentUserProfile | null>(null);
  const [typedName, setName] = useState<string | null>(null);
  const [typedEmail, setEmail] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);
  const { submitting, error, submit } = useSubmit(t("auth.errors.unknownError"));

  // The page sits in front of the session gate, so a signed-in visitor is looked up here.
  useOnKeyChange("me", () => {
    void fetchCurrentUser()
      .catch(() => null)
      .then(setMe);
  });

  const name = typedName ?? me?.displayName ?? "";
  const email = typedEmail ?? me?.email ?? "";

  const invalid = token === "" || info.error?.details?.["reason"] === AuthErrors.invalidJoinLink;
  if (invalid) {
    return (
      <LinkUnusable
        reason={t("auth.errors.invalidJoinLink")}
        actionLabel={t("auth.join.toLogin")}
        actionHref={loginHref}
        actionVariant="default"
      />
    );
  }
  if (info.data === null) {
    return info.error === null ? null : (
      <AuthCard title={t("auth.join.title")}>
        <AuthNotice tone="error">{t(info.error.i18nKey, info.error.i18nParams)}</AuthNotice>
      </AuthCard>
    );
  }
  const company = info.data.companyName;

  if (requested) {
    return (
      <AuthCard title={company}>
        <AuthNotice tone="success">{t("auth.join.done", { company })}</AuthNotice>
      </AuthCard>
    );
  }

  const onSubmit = (): void => {
    void submit(async () => {
      const result = await dispatcher.write(AuthHandlers.joinRequest, { token, name, email });
      if (!result.isSuccess) return t(result.error.i18nKey, result.error.i18nParams);
      setRequested(true);
      return null;
    });
  };

  return (
    <AuthCard title={company}>
      <p className="text-sm text-muted-foreground">{t("auth.join.intro", { company })}</p>
      <Form
        onSubmit={(e) => {
          e?.preventDefault();
          onSubmit();
        }}
      >
        <Field id="join-name" label={t("auth.join.name")} required>
          <Input
            kind="text"
            id="join-name"
            name="join-name"
            value={name}
            onChange={setName}
            disabled={submitting}
            required
            autoComplete="name"
          />
        </Field>
        <Field id="join-email" label={t("auth.join.email")} required>
          <Input
            kind="email"
            id="join-email"
            name="join-email"
            value={email}
            onChange={setEmail}
            disabled={submitting}
            required
            autoComplete="email"
          />
        </Field>
        {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
        <Button type="submit" loading={submitting} disabled={submitting}>
          {t("auth.join.submit")}
        </Button>
      </Form>
    </AuthCard>
  );
}
