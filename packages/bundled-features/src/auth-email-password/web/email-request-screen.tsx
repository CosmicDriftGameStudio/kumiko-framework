import { usePrimitives, useSubmit, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import type { AuthTokenResult } from "./auth-client.ts";
import { AuthCard, AuthNotice } from "./auth-form-primitives.tsx";

export type EmailRequestTextKeys = {
  readonly title: string;
  readonly intro: string;
  readonly email: string;
  readonly submit: string;
  readonly submitting: string;
  readonly successTitle: string;
  readonly successBody: string;
  readonly backToLogin: string;
  readonly rateLimitedWithMinutes: string;
};

export type EmailRequestScreenProps = {
  readonly title?: string;
  readonly subtitle?: ReactNode;
  readonly loginHref: string;
  readonly fieldId: string;
  readonly textKeys: EmailRequestTextKeys;
  /** Pre-filled address; the field stays editable and nothing is sent until the person submits. */
  readonly initialEmail?: string;
  readonly submitEmail: (email: string) => Promise<AuthTokenResult>;
};

// Shared by the silent-success email forms (forgot password, account unlock): the UI shows the
// same confirmation whether or not the address belongs to an account.
export function EmailRequestScreen({
  title,
  subtitle,
  loginHref,
  fieldId,
  textKeys,
  initialEmail = "",
  submitEmail,
}: EmailRequestScreenProps): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button, Link } = usePrimitives();
  const [email, setEmail] = useState(initialEmail);
  const [done, setDone] = useState(false);
  const { submitting, error, submit } = useSubmit(t("auth.errors.unknownError"));

  const doSubmit = (): Promise<void> =>
    submit(async () => {
      const res = await submitEmail(email);
      if (res.ok) {
        setDone(true);
        return null;
      }
      if (res.error.reason !== "rate_limited") return t("auth.errors.unknownError");
      const { retryAfterSeconds } = res.error;
      return retryAfterSeconds !== undefined
        ? t(textKeys.rateLimitedWithMinutes, { minutes: Math.ceil(retryAfterSeconds / 60) })
        : t("auth.errors.rateLimited");
    });

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    void doSubmit();
  };

  const effectiveTitle = title ?? t(textKeys.title);

  return (
    <AuthCard title={effectiveTitle} subtitle={subtitle}>
      {done ? (
        <>
          <AuthNotice tone="success">
            <p className="font-medium text-foreground">{t(textKeys.successTitle)}</p>
            <p className="mt-1">{t(textKeys.successBody)}</p>
          </AuthNotice>
          <Link href={loginHref} variant="muted">
            {t(textKeys.backToLogin)}
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t(textKeys.intro)}</p>
          <Form onSubmit={onSubmit}>
            <Field id={fieldId} label={t(textKeys.email)} required>
              <Input
                kind="text"
                id={fieldId}
                name={fieldId}
                value={email}
                onChange={setEmail}
                disabled={submitting}
                required
              />
            </Field>
            {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
            <Button type="submit" loading={submitting} disabled={submitting}>
              {submitting ? t(textKeys.submitting) : t(textKeys.submit)}
            </Button>
          </Form>
          <Link href={loginHref} variant="muted" className="self-center">
            {t(textKeys.backToLogin)}
          </Link>
        </>
      )}
    </AuthCard>
  );
}
