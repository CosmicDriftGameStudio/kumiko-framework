import type { SecretMintScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, type RefObject, useEffect, useMemo, useState } from "react";
import { FormScreenLayout } from "../components/form-screen-layout.tsx";
import { RenderEdit } from "../components/render-edit.tsx";
import { useIsEmbeddedScreen } from "../context/embedded-screen-context.tsx";
import { cachedDateTimeFormat } from "../headless/format/number-format-cache.ts";
import type { SubmitResult, Translate } from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { usePageHeaderSlotAvailable } from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import {
  synthesizeActionFormEntity,
  synthesizeSecretMintConfirmScreen,
} from "./action-form-shim.ts";
import { buildInitialValues } from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { tenantCurrencyMoneyFieldNames, useMoneyCurrencyOverrides } from "./money-currency.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";

const ACKNOWLEDGE_MISSING_ISSUES = [
  {
    path: "secret-mint-acknowledge",
    code: "required",
    i18nKey: "kumiko.validation.required",
  },
] as const;

// The closing button appears where the mint button was: the second half of a double-click
// must not close the only view of the secret.
const CLOSE_GUARD_MS = 600;

function useCloseGuard(): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), CLOSE_GUARD_MS);
    return () => clearTimeout(timer);
  }, []);
  return !elapsed;
}

export function isBlank(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  return Array.isArray(value) && value.length === 0;
}

// The secret is shown only once, so a malformed side value must never throw here.
function formatRevealDate(raw: string, locale: string): string {
  const date = new Date(raw);
  return Number.isNaN(date.getTime())
    ? raw
    : cachedDateTimeFormat(locale, { dateStyle: "long" }).format(date);
}

// Entity-less forms have no `entity.defaultCurrency`; same fallback as actionForm.
export const SECRET_MINT_CURRENCY_FALLBACK = "EUR";
const NO_FIELDS: Readonly<Record<string, unknown>> = {};

// The confirm step's synthesized form; undefined parts for a screen without `confirm`.
export function useConfirmForm(screen: SecretMintScreenDefinition) {
  const confirm = screen.confirm;
  const confirmEntity = useMemo(
    () => (confirm !== undefined ? synthesizeActionFormEntity(confirm.fields) : undefined),
    [confirm],
  );
  const confirmScreen = useMemo(
    () => (confirm !== undefined ? synthesizeSecretMintConfirmScreen(screen, confirm) : undefined),
    [screen, confirm],
  );
  const confirmFields = confirm?.fields ?? NO_FIELDS;
  const confirmTenantCurrencyFields = useMemo(
    () => tenantCurrencyMoneyFieldNames(confirmFields),
    [confirmFields],
  );
  const { overrides: confirmCurrencyOverrides, loading: confirmCurrencyLoading } =
    useMoneyCurrencyOverrides(
      confirmFields,
      confirmTenantCurrencyFields,
      SECRET_MINT_CURRENCY_FALLBACK,
    );
  const confirmInitial = useMemo(
    () =>
      confirm !== undefined
        ? buildInitialValues(confirm.fields, undefined, confirmCurrencyOverrides)
        : undefined,
    [confirm, confirmCurrencyOverrides],
  );

  return {
    entity: confirmEntity,
    screen: confirmScreen,
    initial: confirmInitial,
    currencyLoading: confirmCurrencyLoading,
  };
}

type RevealField = SecretMintScreenDefinition["reveal"]["fields"][number];

function revealText(display: RevealField["display"], raw: unknown, locale: string): string {
  if (display === "list" && Array.isArray(raw)) return raw.map((v) => String(v)).join("\n");
  return display === "date" ? formatRevealDate(String(raw), locale) : String(raw);
}

function revealValue(field: RevealField, raw: unknown, translate: Translate, locale: string) {
  const display = field.display ?? "code";
  return {
    label: translate(field.label),
    value: revealText(display, raw, locale),
    ...(field.description !== undefined && { description: translate(field.description) }),
    copyable: field.copyable ?? true,
    multiline: display === "list",
    ...(display === "qr" && { qr: true }),
    ...(display === "appUrl" && { open: "appUrl" as const }),
    ...(display === "date" && { open: "text" as const }),
  };
}

// Mounted when the reveal phase starts, so the close guard runs once per phase.
export function SecretMintReveal({
  schema,
  screen,
  translate,
  revealed,
  confirmForm,
  width,
  carriedRef,
  onFinish,
  onCancel,
}: {
  readonly schema: FeatureSchema;
  readonly screen: SecretMintScreenDefinition;
  readonly translate?: Translate;
  readonly revealed: Readonly<Record<string, unknown>>;
  readonly confirmForm: ReturnType<typeof useConfirmForm>;
  readonly width: ReturnType<typeof synthesizeSecretMintConfirmScreen>["layout"]["width"];
  /** Mint-payload fields the confirm submit sends along; never rendered. */
  readonly carriedRef: RefObject<Readonly<Record<string, unknown>>>;
  readonly onFinish: () => void;
  /** Way out of the confirm step. */
  readonly onCancel: () => void;
}): ReactNode {
  const { Banner, Button, Section, SecretReveal, Field, Input, PageHeader } = usePrimitives();
  const pageHeaderSlotAvailable = usePageHeaderSlotAvailable();
  const isEmbedded = useIsEmbeddedScreen();
  const t = useTranslation();
  const locale = useLocale().locale();
  const effectiveTranslate = translate ?? t;
  const [acknowledged, setAcknowledged] = useState(false);
  const [acknowledgeMissing, setAcknowledgeMissing] = useState(false);
  // A second mint answer (the mint form remounted mid-submit) replaces the secret; it needs its own acknowledgement.
  const [shownSecret, setShownSecret] = useState(revealed);
  if (shownSecret !== revealed) {
    setShownSecret(revealed);
    setAcknowledged(false);
    setAcknowledgeMissing(false);
  }
  const closeGuarded = useCloseGuard();
  const confirm = screen.confirm;

  const values = screen.reveal.fields.flatMap((field) => {
    const raw = revealed[field.field];
    return isBlank(raw) ? [] : [revealValue(field, raw, effectiveTranslate, locale)];
  });
  const revealTitle = effectiveTranslate(screen.reveal.title ?? "kumiko.secretMint.title");
  const acknowledgeKey = screen.reveal.acknowledge;
  const acknowledgeBlocked = acknowledgeKey !== undefined && !acknowledged;
  const revealContent = (
    <>
      {screen.reveal.hint !== undefined ? (
        <Banner variant="primary" icon="info" testId="kumiko-screen-secret-mint-hint">
          {effectiveTranslate(screen.reveal.hint)}
        </Banner>
      ) : (
        <Banner variant="warning" icon="alert-triangle" testId="kumiko-screen-secret-mint-warning">
          {effectiveTranslate(screen.reveal.warning ?? "kumiko.secretMint.warning")}
        </Banner>
      )}
      <SecretReveal
        values={values}
        copyLabel={effectiveTranslate("kumiko.secretMint.copy")}
        copiedLabel={effectiveTranslate("kumiko.secretMint.copied")}
        testId="kumiko-screen-secret-mint-reveal"
      />
      {acknowledgeKey !== undefined && (
        <Field
          id="secret-mint-acknowledge"
          label={effectiveTranslate(acknowledgeKey)}
          layout="inline"
          testId="secret-mint-acknowledge"
          {...(acknowledgeMissing && !acknowledged && { issues: ACKNOWLEDGE_MISSING_ISSUES })}
        >
          <Input
            kind="boolean"
            id="secret-mint-acknowledge"
            name="secret-mint-acknowledge"
            value={acknowledged}
            onChange={setAcknowledged}
          />
        </Field>
      )}
    </>
  );
  // One screen form like the mint phase: the reveal leads the form column
  // instead of the confirm form nesting a second card inside a card.
  if (
    confirm !== undefined &&
    confirmForm.entity !== undefined &&
    confirmForm.screen !== undefined
  ) {
    // Hold until a tenant-declared currency lands, else the form would seed (and
    // on a fast click submit) the fallback currency.
    if (confirmForm.currencyLoading) {
      return <QueryLoadingBanner />;
    }
    return (
      <RenderEdit
        screen={confirmForm.screen}
        i18nScreenId={screen.id}
        entity={confirmForm.entity}
        featureName={schema.featureName}
        initial={confirmForm.initial ?? {}}
        writeCommand={confirm.handler}
        payloadMode="values"
        buildPayload={(snapshot) => ({ ...snapshot.values, ...carriedRef.current })}
        onSubmit={(result: SubmitResult<unknown>) => {
          if (result.isSuccess) onFinish();
        }}
        onCancel={onCancel}
        fillScreenHeight
        submitBlocked={acknowledgeBlocked}
        leadContent={
          <Section
            {...(!isEmbedded && { title: revealTitle })}
            testId="kumiko-screen-secret-mint-card"
          >
            {revealContent}
          </Section>
        }
        {...(translate !== undefined && { translate })}
        {...(confirm.submitLabel !== undefined && { submitLabel: confirm.submitLabel })}
      />
    );
  }
  const closeBlocked = acknowledgeKey !== undefined ? !acknowledged : closeGuarded;
  return (
    <>
      {pageHeaderSlotAvailable && <PageHeader title={revealTitle} />}
      <FormScreenLayout
        {...(width !== undefined && { width })}
        testId="kumiko-screen-secret-mint-form"
        onSubmit={() => {
          // Android draws this button in the header bar and never greys it out there.
          if (acknowledgeBlocked) setAcknowledgeMissing(true);
          else if (!closeBlocked) onFinish();
        }}
        actions={
          <Button
            type="submit"
            variant="primary"
            disabled={closeBlocked}
            testId="kumiko-screen-secret-mint-confirm"
          >
            {effectiveTranslate(screen.reveal.confirmLabel ?? "kumiko.secretMint.confirm")}
          </Button>
        }
      >
        <Section
          {...(!pageHeaderSlotAvailable && !isEmbedded && { title: revealTitle })}
          testId="kumiko-screen-secret-mint-card"
        >
          {revealContent}
        </Section>
      </FormScreenLayout>
    </>
  );
}
