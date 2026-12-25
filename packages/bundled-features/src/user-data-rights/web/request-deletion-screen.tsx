// RequestAccountDeletionScreen — anonymous Apex screen, step 1: email form
// → user-data-rights:write:request-deletion-by-email. Enumeration-safe: always
// shows a "If an account exists, the email is on its way" confirmation, even
// when the server has determined internally that the email does not exist.
//
// The app mounts this screen at an Apex route (e.g. /delete-account) via
// createPublicSurface; the page shell provides the surrounding chrome.

import {
  useDispatcher,
  usePrimitives,
  useSubmit,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import { DeletionConsequences } from "./deletion-consequences.tsx";

const REQUEST_BY_EMAIL = "user-data-rights:write:request-deletion-by-email";

export type RequestAccountDeletionScreenProps = {
  readonly title?: string;
  /** The app's deletion grace period; names the deletion day before the request. */
  readonly gracePeriodDays?: number;
};

export function RequestAccountDeletionScreen({
  title,
  gracePeriodDays,
}: RequestAccountDeletionScreenProps): ReactNode {
  const t = useTranslation();
  const dispatcher = useDispatcher();
  const { Form, Field, Input, Button, Banner, Card } = usePrimitives();
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [kept, setKept] = useState(false);
  const failed = t("userDataRights.deletion.request.error");
  const { submitting, error, submit } = useSubmit(failed);

  const doSubmit = (): Promise<void> =>
    submit(async () => {
      const res = await dispatcher.write(REQUEST_BY_EMAIL, { email });
      if (!res.isSuccess) return failed;
      setDone(true);
      return null;
    });

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    void doSubmit();
  };

  return (
    <Card
      // biome-ignore lint/plugin: narrow centered confirmation card, not a screen container
      className="w-full max-w-sm mx-auto"
      options={{ padded: false }}
      slots={{
        header: (
          <div className="flex flex-col space-y-1.5 p-6 pb-4">
            <h1 className="text-xl font-semibold tracking-tight">
              {title ?? t("userDataRights.deletion.request.title")}
            </h1>
          </div>
        ),
      }}
    >
      {kept ? (
        <div className="p-6 pt-0">
          <Banner variant="info">{t("userDataRights.deletion.consequences.kept")}</Banner>
        </div>
      ) : done ? (
        <div className="p-6 pt-0">
          <Banner variant="info">
            <p className="font-medium text-foreground">
              {t("userDataRights.deletion.request.successTitle")}
            </p>
            <p className="mt-1">{t("userDataRights.deletion.request.successBody")}</p>
          </Banner>
        </div>
      ) : (
        <div className="p-6 pt-0 flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {t("userDataRights.deletion.request.intro")}
          </p>
          <DeletionConsequences gracePeriodDays={gracePeriodDays} />
          <Form chromeless onSubmit={onSubmit}>
            <div className="flex flex-col gap-4">
              <Field id="delete-email" label={t("userDataRights.deletion.request.email")} required>
                <Input
                  kind="text"
                  id="delete-email"
                  name="delete-email"
                  value={email}
                  onChange={setEmail}
                  disabled={submitting}
                  required
                />
              </Field>
              {error !== null && <Banner variant="error">{error}</Banner>}
              <Button type="submit" loading={submitting} disabled={submitting}>
                {submitting
                  ? t("userDataRights.deletion.request.submitting")
                  : t("userDataRights.deletion.request.submit")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => setKept(true)}
              >
                {t("userDataRights.deletion.consequences.keep")}
              </Button>
            </div>
          </Form>
        </div>
      )}
    </Card>
  );
}
