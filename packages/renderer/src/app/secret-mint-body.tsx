import type { SecretMintScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FormScreenLayout } from "../components/form-screen-layout.tsx";
import { RenderEdit } from "../components/render-edit.tsx";
import { useIsEmbeddedScreen } from "../context/embedded-screen-context.tsx";
import { rendererError } from "../dev-console.ts";
import { cachedDateTimeFormat } from "../headless/format/number-format-cache.ts";
import type { SubmitResult, Translate } from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { usePageHeaderSlotAvailable } from "../page-header-slot.ts";
import { usePrimitives } from "../primitives.tsx";
import {
  synthesizeActionFormEntity,
  synthesizeActionFormScreen,
  synthesizeSecretMintConfirmScreen,
} from "./action-form-shim.ts";
import {
  ActionFormLoadStatus,
  fieldDescriptionResolver,
  isSecretFormField,
  useActionFormLoad,
} from "./action-form-support.tsx";
import {
  buildInitialValues,
  mergeSearchParamsIntoInitial,
  tenantCurrencyMoneyFieldNames,
  useMoneyCurrencyOverrides,
} from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { hiddenRequiredFieldsFilled, layoutFieldNames } from "./layout-fields.ts";
import { useInitialValuesHandoff, useNav } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { navigateToReturnOr, useReturnTarget } from "./return-to.tsx";

export type SecretMintBodyProps = {
  readonly schema: FeatureSchema;
  readonly screen: SecretMintScreenDefinition;
  readonly translate?: Translate;
};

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

function useCloseGuard(revealed: boolean): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!revealed) return;
    const timer = setTimeout(() => setElapsed(true), CLOSE_GUARD_MS);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [revealed]);
  return !elapsed;
}

function extractRevealValue(data: unknown, field: string): unknown {
  if (typeof data !== "object" || data === null) return undefined;
  if (!Object.hasOwn(data, field)) return undefined;
  return propertyOf(data, field);
}

function extractCarriedValues(
  data: unknown,
  carry: readonly string[],
): Readonly<Record<string, unknown>> {
  const carried: Record<string, unknown> = {};
  for (const field of carry) {
    const value = extractRevealValue(data, field);
    if (value === undefined) continue;
    carried[field] = value;
  }
  return carried;
}

// Entity-less forms have no `entity.defaultCurrency`; same fallback as actionForm.
const SECRET_MINT_CURRENCY_FALLBACK = "EUR";
const NO_FIELDS: Readonly<Record<string, unknown>> = {};

function isBlank(value: unknown): boolean {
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

// Mint form → one-time reveal → optional confirm → done. The revealed values
// live ONLY in this component's `revealed` state — never in the URL, a query
// cache, or nav — the write-handler's success payload is the only place the
// secret ever exists. onSubmit copies exclusively the fields
// declared in `screen.reveal.fields` out of that payload (a whitelist, never
// the payload as a whole) so an unrelated field (e.g. an internal "id") can
// never leak into the reveal. `screen.confirm` (e.g. TOTP enroll:
// scan the code, then enter one) works the same way for its own carried
// mint-payload fields — those live only in `carriedRef`, never in React state
// that gets rendered, never in the confirm form's own values.
export function SecretMintBody({ schema, screen, translate }: SecretMintBodyProps): ReactNode {
  const nav = useNav();
  const returnTarget = useReturnTarget(screen.id);
  const { Card, Banner, Button, Section, SecretReveal, Field, Input, PageHeader } = usePrimitives();
  const pageHeaderSlotAvailable = usePageHeaderSlotAvailable();
  const isEmbedded = useIsEmbeddedScreen();
  const t = useTranslation();
  const locale = useLocale().locale();
  const effectiveTranslate = translate ?? t;
  const synthEntity = useMemo(() => synthesizeActionFormEntity(screen.fields), [screen.fields]);
  const synthScreen = useMemo(() => synthesizeActionFormScreen(screen), [screen]);
  const handoffValues = useInitialValuesHandoff(screen.id);
  const mintTenantCurrencyFields = useMemo(
    () => tenantCurrencyMoneyFieldNames(screen.fields),
    [screen.fields],
  );
  const { overrides: mintCurrencyOverrides, loading: mintCurrencyLoading } =
    useMoneyCurrencyOverrides(
      screen.fields,
      mintTenantCurrencyFields,
      SECRET_MINT_CURRENCY_FALLBACK,
    );
  const loadableFieldNames = useMemo(
    () =>
      Object.entries(screen.fields)
        .filter(([, field]) => !isSecretFormField(field))
        .map(([name]) => name),
    [screen.fields],
  );
  const actionLoad = useMemo(
    () => (screen.load === undefined ? undefined : { query: screen.load.query, singleton: true }),
    [screen.load],
  );
  const loadState = useActionFormLoad(actionLoad, undefined, loadableFieldNames);
  const loadedValues = loadState?.status === "ready" ? loadState.values : undefined;
  const initial = useMemo(
    () => ({
      ...mergeSearchParamsIntoInitial(screen.fields, {
        searchParams: nav.searchParams,
        urlPrefillFields: screen.urlPrefillFields,
        renderableFields: layoutFieldNames(synthScreen),
        // A mint form has no entity either, so its money fields name their own
        // currency source.
        ...(mintCurrencyOverrides !== undefined && {
          moneyCurrencyOverrides: mintCurrencyOverrides,
        }),
        ...(handoffValues !== undefined && { handoffValues }),
      }),
      // The loaded answer wins over field defaults and URL prefill.
      ...loadedValues,
    }),
    [
      loadedValues,
      screen.fields,
      screen.urlPrefillFields,
      nav.searchParams,
      synthScreen,
      handoffValues,
      mintCurrencyOverrides,
    ],
  );
  const [revealed, setRevealed] = useState<Readonly<Record<string, unknown>> | null>(null);
  const [done, setDone] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [acknowledgeMissing, setAcknowledgeMissing] = useState(false);
  // The secret was minted server-side but none of the declared reveal fields
  // came back; the mint form must not return (a re-mint would invalidate it).
  const [revealMissing, setRevealMissing] = useState(false);
  // Never rendered, never merged into `revealed` or the confirm form's
  // initial values — read only from `buildPayload` at confirm-submit time.
  const carriedRef = useRef<Readonly<Record<string, unknown>>>({});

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

  const handleSubmitted = useCallback(
    (result: SubmitResult<unknown>) => {
      if (!result.isSuccess) return;
      const values: Record<string, unknown> = {};
      for (const revealField of screen.reveal.fields) {
        const value = extractRevealValue(result.data, revealField.field);
        if (value === undefined) continue;
        values[revealField.field] = value;
      }
      if (Object.values(values).every(isBlank)) {
        rendererError(
          `secretMint "${screen.id}": write result carried no value for reveal fields [${screen.reveal.fields
            .map((revealField) => revealField.field)
            .join(", ")}]`,
        );
        setRevealMissing(true);
        return;
      }
      setAcknowledged(false);
      setAcknowledgeMissing(false);
      setRevealed(values);
      carriedRef.current =
        confirm?.carry !== undefined ? extractCarriedValues(result.data, confirm.carry) : {};
    },
    [screen.id, screen.reveal.fields, confirm?.carry],
  );

  const handleCancel = useMemo<(() => void) | undefined>(() => {
    const target = screen.cancelTarget ?? screen.redirect;
    if (target === undefined || target === false) return undefined;
    return () => {
      // A native stack keeps this screen mounted after navigate; drop the secret first.
      setRevealed(null);
      carriedRef.current = {};
      navigateToReturnOr(nav, returnTarget, () => nav.navigate({ screenId: lastSegment(target) }));
    };
  }, [nav, screen.redirect, screen.cancelTarget, returnTarget]);

  // The confirm step must always offer a way out: a failed confirm (e.g. an
  // expired setup token) otherwise leaves a form that can only keep failing.
  // Restarting re-mints, which issues a fresh secret and invalidates this one.
  const restartMint = useCallback(() => {
    setRevealed(null);
    carriedRef.current = {};
  }, []);

  // Ends the reveal phase for both paths (the bare acknowledge button, and a
  // successful confirm submit): clears the secret and the carried values, then
  // either navigates (screen.redirect) or shows a done-state — never falls
  // back to re-rendering the mint form, which would let a stray click mint
  // (and invalidate) the secret again.
  const finishMint = useCallback(() => {
    setRevealed(null);
    carriedRef.current = {};
    const redirect = screen.redirect;
    if (redirect !== undefined) {
      navigateToReturnOr(nav, returnTarget, () =>
        nav.navigate({ screenId: lastSegment(redirect) }),
      );
    } else {
      setDone(true);
    }
  }, [nav, screen.redirect, returnTarget]);

  const handleConfirmSubmitted = useCallback(
    (result: SubmitResult<unknown>) => {
      if (result.isSuccess) finishMint();
    },
    [finishMint],
  );

  const closeGuarded = useCloseGuard(revealed !== null);

  if (done) {
    return (
      <Card options={{ screenBody: true }}>
        <Banner variant="info" testId="kumiko-screen-secret-mint-done">
          {effectiveTranslate(confirm?.doneMessage ?? "kumiko.secretMint.done")}
        </Banner>
      </Card>
    );
  }

  if (revealMissing) {
    return (
      <Card options={{ screenBody: true }}>
        <Banner variant="error" testId="kumiko-screen-secret-mint-missing">
          {effectiveTranslate("kumiko.form.error.generic")}
        </Banner>
      </Card>
    );
  }

  if (revealed !== null) {
    const values = screen.reveal.fields.flatMap((revealField) => {
      const raw = revealed[revealField.field];
      if (isBlank(raw)) return [];
      const display = revealField.display ?? "code";
      const value =
        display === "list" && Array.isArray(raw)
          ? raw.map((v) => String(v)).join("\n")
          : display === "date"
            ? formatRevealDate(String(raw), locale)
            : String(raw);
      return [
        {
          label: effectiveTranslate(revealField.label),
          value,
          ...(revealField.description !== undefined && {
            description: effectiveTranslate(revealField.description),
          }),
          copyable: revealField.copyable ?? true,
          multiline: display === "list",
          ...(display === "qr" && { qr: true }),
          ...(display === "appUrl" && { open: "appUrl" as const }),
          ...(display === "date" && { open: "text" as const }),
        },
      ];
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
          <Banner
            variant="warning"
            icon="alert-triangle"
            testId="kumiko-screen-secret-mint-warning"
          >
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
    // instead of the confirm form nesting a second card inside a card. The
    // keys stop the mint and confirm forms sharing one instance (and its
    // submit state) across phases.
    if (confirm !== undefined && confirmEntity !== undefined && confirmScreen !== undefined) {
      // Hold until a tenant-declared currency lands, else the form would seed (and
      // on a fast click submit) the fallback currency.
      if (confirmCurrencyLoading) {
        return <QueryLoadingBanner />;
      }
      return (
        <RenderEdit
          key="confirm"
          screen={confirmScreen}
          i18nScreenId={screen.id}
          entity={confirmEntity}
          featureName={schema.featureName}
          initial={confirmInitial ?? {}}
          writeCommand={confirm.handler}
          payloadMode="values"
          buildPayload={(snapshot) => ({ ...snapshot.values, ...carriedRef.current })}
          onSubmit={handleConfirmSubmitted}
          onCancel={handleCancel ?? restartMint}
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
          {...(synthScreen.layout.width !== undefined && { width: synthScreen.layout.width })}
          testId="kumiko-screen-secret-mint-form"
          onSubmit={() => {
            // Android draws this button in the header bar and never greys it out there.
            if (acknowledgeBlocked) setAcknowledgeMissing(true);
            else if (!closeBlocked) finishMint();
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

  // Only the mint phase waits for the load; the reveal above stays put if a reload ever fires.
  if (loadState !== undefined && loadState.status !== "ready") {
    return (
      <ActionFormLoadStatus state={loadState} screenId={screen.id} translate={effectiveTranslate} />
    );
  }

  if (mintCurrencyLoading) {
    return <QueryLoadingBanner />;
  }

  return (
    <RenderEdit
      key="mint"
      screen={synthScreen}
      entity={synthEntity}
      featureName={schema.featureName}
      initial={initial}
      extensionInitialValues={initial}
      {...(screen.submitPrefilled === true && {
        submitWithoutChanges: hiddenRequiredFieldsFilled(synthScreen, screen.fields, initial),
      })}
      writeCommand={screen.handler}
      payloadMode="values"
      onSubmit={handleSubmitted}
      fillScreenHeight
      {...(handleCancel !== undefined && { onCancel: handleCancel })}
      {...(translate !== undefined && { translate })}
      {...(screen.submitLabel !== undefined && { submitLabel: screen.submitLabel })}
      {...(screen.submitStyle !== undefined && { submitVariant: screen.submitStyle })}
      {...(screen.fieldDescriptions !== undefined && {
        fieldDescription: fieldDescriptionResolver(screen.fieldDescriptions, effectiveTranslate),
      })}
    />
  );
}
