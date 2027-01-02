import type { SecretMintScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { ownPropertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { RenderEdit } from "../components/render-edit.tsx";
import { rendererError } from "../dev-console.ts";
import type { SubmitResult, Translate } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { synthesizeActionFormEntity, synthesizeActionFormScreen } from "./action-form-shim.ts";
import {
  ActionFormLoadStatus,
  fieldDescriptionResolver,
  isSecretFormField,
  useActionFormLoad,
} from "./action-form-support.tsx";
import { mergeSearchParamsIntoInitial } from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { hiddenRequiredFieldsFilled, layoutFieldNames } from "./layout-fields.ts";
import { tenantCurrencyMoneyFieldNames, useMoneyCurrencyOverrides } from "./money-currency.ts";
import { useInitialValuesHandoff, useNav } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { navigateToReturnOr, useReturnTarget } from "./return-to.tsx";
import {
  isBlank,
  SECRET_MINT_CURRENCY_FALLBACK,
  SecretMintReveal,
  useConfirmForm,
} from "./secret-mint-reveal.tsx";

export type SecretMintBodyProps = {
  readonly schema: FeatureSchema;
  readonly screen: SecretMintScreenDefinition;
  readonly translate?: Translate;
};

function pickOwnValues(
  data: unknown,
  fields: readonly string[],
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const value = ownPropertyOf(data, field);
      return value === undefined ? [] : [[field, value]];
    }),
  );
}

// Everything the mint form itself needs: synthesized screen, prefill and the loads it waits for.
function useMintForm(screen: SecretMintScreenDefinition) {
  const nav = useNav();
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
  return { synthEntity, synthScreen, initial, loadState, currencyLoading: mintCurrencyLoading };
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
  const { Card, Banner } = usePrimitives();
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const mint = useMintForm(screen);
  const [revealed, setRevealed] = useState<Readonly<Record<string, unknown>> | null>(null);
  const [done, setDone] = useState(false);
  // The secret was minted server-side but none of the declared reveal fields
  // came back; the mint form must not return (a re-mint would invalidate it).
  const [revealMissing, setRevealMissing] = useState(false);
  // Never rendered, never merged into `revealed` or the confirm form's
  // initial values — read only from `buildPayload` at confirm-submit time.
  const carriedRef = useRef<Readonly<Record<string, unknown>>>({});
  const confirm = screen.confirm;
  const confirmForm = useConfirmForm(screen);

  const handleSubmitted = useCallback(
    (result: SubmitResult<unknown>) => {
      if (!result.isSuccess) return;
      const revealFields = screen.reveal.fields.map((revealField) => revealField.field);
      const values = pickOwnValues(result.data, revealFields);
      if (Object.values(values).every(isBlank)) {
        rendererError(
          `secretMint "${screen.id}": write result carried no value for reveal fields [${revealFields.join(", ")}]`,
        );
        setRevealMissing(true);
        return;
      }
      setRevealed(values);
      carriedRef.current =
        confirm?.carry !== undefined ? pickOwnValues(result.data, confirm.carry) : {};
    },
    [screen.id, screen.reveal.fields, confirm?.carry],
  );

  const dropSecret = useCallback(() => {
    setRevealed(null);
    carriedRef.current = {};
  }, []);

  const handleCancel = useMemo<(() => void) | undefined>(() => {
    const target = screen.cancelTarget ?? screen.redirect;
    if (target === undefined || target === false) return undefined;
    return () => {
      // A native stack keeps this screen mounted after navigate; drop the secret first.
      dropSecret();
      navigateToReturnOr(nav, returnTarget, () => nav.navigate({ screenId: lastSegment(target) }));
    };
  }, [nav, screen.redirect, screen.cancelTarget, returnTarget, dropSecret]);

  // Ends the reveal phase for both paths (the bare acknowledge button, and a
  // successful confirm submit): clears the secret and the carried values, then
  // either navigates (screen.redirect) or shows a done-state — never falls
  // back to re-rendering the mint form, which would let a stray click mint
  // (and invalidate) the secret again.
  const finishMint = useCallback(() => {
    dropSecret();
    const redirect = screen.redirect;
    if (redirect !== undefined) {
      navigateToReturnOr(nav, returnTarget, () =>
        nav.navigate({ screenId: lastSegment(redirect) }),
      );
    } else {
      setDone(true);
    }
  }, [nav, screen.redirect, returnTarget, dropSecret]);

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
    return (
      <SecretMintReveal
        schema={schema}
        screen={screen}
        revealed={revealed}
        confirmForm={confirmForm}
        width={mint.synthScreen.layout.width}
        carriedRef={carriedRef}
        onFinish={finishMint}
        // The confirm step must always offer a way out: a failed confirm (e.g. an
        // expired setup token) otherwise leaves a form that can only keep failing.
        // Restarting re-mints, which issues a fresh secret and invalidates this one.
        onCancel={handleCancel ?? dropSecret}
        {...(translate !== undefined && { translate })}
      />
    );
  }

  // Only the mint phase waits for the load; the reveal above stays put if a reload ever fires.
  if (mint.loadState !== undefined && mint.loadState.status !== "ready") {
    return (
      <ActionFormLoadStatus
        state={mint.loadState}
        screenId={screen.id}
        translate={effectiveTranslate}
      />
    );
  }

  if (mint.currencyLoading) {
    return <QueryLoadingBanner />;
  }

  return (
    <RenderEdit
      screen={mint.synthScreen}
      entity={mint.synthEntity}
      featureName={schema.featureName}
      initial={mint.initial}
      extensionInitialValues={mint.initial}
      {...(screen.submitPrefilled === true && {
        submitWithoutChanges: hiddenRequiredFieldsFilled(
          mint.synthScreen,
          screen.fields,
          mint.initial,
        ),
      })}
      writeCommand={screen.handler}
      {...(screen.returnsSecret && { answerHoldsSecret: true })}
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
