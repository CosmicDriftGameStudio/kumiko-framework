// Shared body of the anonymous deletion screens (confirm, cancel): reads the token from the URL
// fragment (`#token=…`, never sent to the server, so it stays out of proxy/access logs) and
// dispatches the token handler on click.

import {
  useDispatcher,
  useLocale,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import { DeletionConsequences, type DeletionLink } from "./deletion-consequences.tsx";
import { formatDate } from "./export-section-body.tsx";

type Phase = "idle" | "submitting" | "success" | "missing" | "invalid" | "error" | "kept";

function gracePeriodEndOf(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null || !("gracePeriodEnd" in data)) return undefined;
  return typeof data.gracePeriodEnd === "string" ? data.gracePeriodEnd : undefined;
}

function readToken(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
}

export type DeletionTokenScreenCopy = {
  readonly title: string;
  readonly intro: string;
  readonly submit: string;
  readonly submitting: string;
  readonly successTitle: string;
  readonly successBody: string;
  readonly invalidToken: string;
  readonly missingToken: string;
  readonly error: string;
};

export type DeletionTokenScreenProps = {
  readonly handler: string;
  readonly copy: DeletionTokenScreenCopy;
  readonly submitVariant: "primary" | "danger";
  readonly title?: string;
  /** Set on the confirm step only: shows the consequences box and the way to keep the account. */
  readonly consequences?: {
    readonly gracePeriodDays?: number | undefined;
    readonly links?: readonly DeletionLink[] | undefined;
  };
};

export function DeletionTokenScreen({
  handler,
  copy,
  submitVariant,
  title,
  consequences,
}: DeletionTokenScreenProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const [gracePeriodEnd, setGracePeriodEnd] = useState<string>();
  const dispatcher = useDispatcher();
  const { Button, Banner, Card } = usePrimitives();
  const [token] = useState(readToken);
  const [phase, setPhase] = useState<Phase>(token.length > 0 ? "idle" : "missing");

  const submit = async (): Promise<void> => {
    setPhase("submitting");
    try {
      const res = await dispatcher.write(handler, { token });
      if (res.isSuccess) setGracePeriodEnd(gracePeriodEndOf(res.data));
      setPhase(res.isSuccess ? "success" : "invalid");
    } catch {
      setPhase("error");
    }
  };

  return (
    <Card
      // biome-ignore lint/plugin: narrow centered confirmation card, not a screen container
      className={`w-full mx-auto ${consequences ? "max-w-xl" : "max-w-sm"}`}
      options={{ padded: false }}
      slots={{
        header: (
          <div className="flex flex-col gap-1.5 p-6 pb-4">
            <h1 className="text-xl font-semibold tracking-tight">{title ?? t(copy.title)}</h1>
          </div>
        ),
      }}
    >
      <div className="p-6 pt-0 flex flex-col gap-4">
        {phase === "success" ? (
          <Banner variant="info">
            <p className="font-medium text-foreground">{t(copy.successTitle)}</p>
            <p className="mt-1">{t(copy.successBody)}</p>
            {consequences && gracePeriodEnd !== undefined && (
              <p className="mt-1">
                {t("userDataRights.deletion.confirm.deletionDate", {
                  date: formatDate(gracePeriodEnd, locale),
                })}
              </p>
            )}
          </Banner>
        ) : phase === "kept" ? (
          <Banner variant="info">{t("userDataRights.deletion.consequences.kept")}</Banner>
        ) : phase === "missing" ? (
          <Banner variant="error">{t(copy.missingToken)}</Banner>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t(copy.intro)}</p>
            {consequences && <DeletionConsequences {...consequences} />}
            {phase === "invalid" && <Banner variant="error">{t(copy.invalidToken)}</Banner>}
            {phase === "error" && <Banner variant="error">{t(copy.error)}</Banner>}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              {consequences && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={phase === "submitting"}
                  onClick={() => setPhase("kept")}
                >
                  {t("userDataRights.deletion.consequences.keep")}
                </Button>
              )}
              <Button
                type="button"
                variant={submitVariant}
                loading={phase === "submitting"}
                disabled={phase === "submitting"}
                onClick={() => void submit()}
              >
                {phase === "submitting" ? t(copy.submitting) : t(copy.submit)}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
