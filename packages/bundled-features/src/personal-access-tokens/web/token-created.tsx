import {
  requestLeave,
  useLocale,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useTranslation,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import type { PatKind } from "./constants.ts";

export type CreatedToken = {
  readonly token: string;
  readonly expiresAt: string;
  readonly kind: PatKind;
  readonly apiOrigin?: string;
  readonly mcpPath?: string;
  readonly guideUrl?: string;
  readonly exampleQuery?: string;
};

function exampleCommand(apiUrl: string, query: string): string {
  return [
    `curl -X POST ${apiUrl}/query \\`,
    `  -H "Authorization: Bearer $API_TOKEN" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"type": "${query}", "payload": {}}'`,
  ].join("\n");
}

export function TokenCreated({
  created,
  onDone,
}: {
  readonly created: CreatedToken;
  readonly onDone: () => void;
}): ReactNode {
  const { Form, Section, Text, Banner, Button, SecretReveal, Disclosure, Link, PageHeader } =
    usePrimitives();
  const t = useTranslation();
  const locale = useLocale().locale();
  const pageHeaderSlotAvailable = usePageHeaderSlotAvailable();
  const [copied, setCopied] = useState(false);

  useUnsavedInputSource(() => !copied, {
    question: {
      title: t("pat.created.leave.title"),
      body: t("pat.created.leave.body"),
      confirm: t("pat.created.leave.confirm"),
      cancel: t("pat.created.leave.back"),
    },
  });

  const { token, kind, mcpPath, exampleQuery, guideUrl } = created;
  const origin = (created.apiOrigin ?? window.location.origin).replace(/\/+$/, "");
  const forAiTool = kind === "mcp";
  const address = forAiTool ? `${origin}${mcpPath ?? ""}` : `${origin}/api`;
  const title = t("pat.created.title");
  const validUntil = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(created.expiresAt));
  const copyLabels = {
    copyLabel: t("kumiko.secretMint.copy"),
    copiedLabel: t("kumiko.secretMint.copied"),
  };

  const example =
    !forAiTool && exampleQuery !== undefined ? (
      <>
        <Text variant="small">{t("pat.created.example.hint")}</Text>
        {guideUrl !== undefined && (
          <Link href={t(guideUrl)} target="_blank" testId="token-created-guide">
            {t("pat.created.example.guide")}
          </Link>
        )}
        <SecretReveal
          {...copyLabels}
          testId="token-created-example"
          values={[
            {
              label: t("pat.created.example.command"),
              value: exampleCommand(address, exampleQuery),
              copyable: true,
              multiline: true,
              open: "text",
            },
          ]}
        />
      </>
    ) : undefined;

  return (
    <>
      {pageHeaderSlotAvailable && <PageHeader title={title} />}
      <Form
        testId="token-created"
        {...(!pageHeaderSlotAvailable && { title })}
        onSubmit={() => requestLeave(onDone)}
        screenForm
        fillHeight
        stickyActions
        actions={
          <Button type="submit" variant="primary" testId="token-created-done">
            {t("pat.created.dismiss")}
          </Button>
        }
      >
        <Section>
          <Banner variant="warning" icon="alert-triangle">
            {t("pat.created.hint")}
          </Banner>
          <SecretReveal
            {...copyLabels}
            testId="token-created-secret"
            onCopied={(value) => {
              if (value === token) setCopied(true);
            }}
            values={[
              {
                label: t("pat.created.token"),
                description: t("pat.created.help.token"),
                value: token,
                copyable: true,
                multiline: false,
              },
            ]}
          />
          <Text>
            {t("pat.created.validUntil")} {validUntil}
          </Text>
        </Section>
        <Section title={t("pat.created.next.title")}>
          {forAiTool ? (
            <Text>{t("pat.created.help.address")}</Text>
          ) : (
            <>
              <Text>1. {t("pat.created.next.enterToken")}</Text>
              <Text>2. {t("pat.created.next.enterAddress")}</Text>
            </>
          )}
          <SecretReveal
            {...copyLabels}
            testId="token-created-address"
            values={[
              {
                label: t(forAiTool ? "pat.created.address" : "pat.created.apiAddress"),
                value: address,
                copyable: true,
                multiline: false,
                open: "text",
              },
            ]}
          />
        </Section>
        {example !== undefined &&
          (Disclosure ? (
            <Disclosure title={t("pat.created.example.title")} testId="token-created-developers">
              {example}
            </Disclosure>
          ) : (
            <Section title={t("pat.created.example.title")}>{example}</Section>
          ))}
      </Form>
    </>
  );
}
