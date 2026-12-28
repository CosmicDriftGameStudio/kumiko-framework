import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { useMemo } from "react";
import { withDerivedValues } from "../components/form-derivation-patch.ts";
import { useOptionalCurrentUser } from "../current-user.tsx";
import { useOptionalTimeZone } from "../i18n.tsx";
import { serverNowMs } from "../server-clock.ts";
import {
  actionFormSubmittableFields,
  synthesizeActionFormEntity,
  synthesizeActionFormScreen,
} from "./action-form-shim.ts";
import {
  DEFAULT_LOAD_ID_PARAM,
  isSecretFormField,
  resolveActionFormRecordId,
  useActionFormLoad,
} from "./action-form-support.tsx";
import { applyEditPrefill } from "./edit-prefill.ts";
import { mergeSearchParamsIntoInitial } from "./entity-edit-prefill.ts";
import { layoutEditFields, layoutFieldNames } from "./layout-fields.ts";
import { tenantCurrencyMoneyFieldNames, useMoneyCurrencyOverrides } from "./money-currency.ts";
import { useNav } from "./nav.tsx";
import { useCarriedReturnInput, useReturnHost } from "./return-to.tsx";

/** The synthesized form of an actionForm and the values it opens with: prefill, currencies and the `load` record. */
export function useActionFormValues(
  screen: ActionFormScreenDefinition,
  {
    entityId,
    initialOverrides,
    handoffValues,
  }: {
    readonly entityId: string | undefined;
    readonly initialOverrides: Readonly<Record<string, unknown>> | undefined;
    readonly handoffValues: Readonly<Record<string, unknown>> | undefined;
  },
) {
  const nav = useNav();
  const currentUser = useOptionalCurrentUser();
  const fallbackTimeZone = useOptionalTimeZone();
  const submittableFields = useMemo(() => actionFormSubmittableFields(screen), [screen]);
  const synthEntity = useMemo(
    () => synthesizeActionFormEntity(submittableFields),
    [submittableFields],
  );
  const synthScreen = useMemo(() => synthesizeActionFormScreen(screen), [screen]);
  const carriedInput = useCarriedReturnInput(useReturnHost());
  // This screen has no entity, so a money field here declares its own currency
  // source (boot-enforced) — without one the form would seed a bare
  // `0` the handler's schema rejects. When a tenant-declared field's config
  // query errors or holds no value there is no entity default to use, and
  // submitting a guessed currency would mis-book the amount — block instead.
  const tenantCurrencyFieldNames = useMemo(
    () => tenantCurrencyMoneyFieldNames(screen.fields),
    [screen.fields],
  );
  const {
    overrides: moneyCurrencyOverrides,
    loading: currencyLoading,
    unresolved: currencyUnresolved,
  } = useMoneyCurrencyOverrides(screen.fields, tenantCurrencyFieldNames, undefined);
  const loadableFieldNames = useMemo(
    () =>
      Object.entries(submittableFields)
        .filter(([, field]) => !isSecretFormField(field))
        .map(([name]) => name),
    [submittableFields],
  );
  const loadPrefill = initialOverrides ?? handoffValues;
  const loadRecordId =
    screen.load !== undefined
      ? resolveActionFormRecordId({
          routeEntityId: entityId,
          prefill: loadPrefill,
          searchParams: nav.searchParams,
          idParam: screen.load.idParam,
        })
      : undefined;
  const loadState = useActionFormLoad(
    screen.load,
    loadRecordId,
    loadableFieldNames,
    screen.summary?.paramsFromLoad,
    loadPrefill,
  );
  // What an aiAssist query gets besides its chip params: the same context the form loads with.
  const aiAssistPayload = useMemo((): Readonly<Record<string, unknown>> => {
    if (screen.load === undefined) return loadPrefill ?? {};
    const idPart =
      screen.load.singleton === true
        ? {}
        : { [screen.load.idParam ?? DEFAULT_LOAD_ID_PARAM]: loadRecordId };
    return { ...(screen.load.passPrefill === true && loadPrefill), ...idPart };
  }, [screen.load, loadPrefill, loadRecordId]);
  const loadedValues = loadState?.status === "ready" ? loadState.values : undefined;
  const initial = useMemo(() => {
    // With `load` the loaded record is the only source of values: a crafted link
    // or a row's params must not seed fields the record would otherwise own.
    const prefillSources =
      screen.load !== undefined
        ? { searchParams: {}, urlPrefillFields: undefined }
        : {
            searchParams: nav.searchParams,
            urlPrefillFields: screen.urlPrefillFields,
            ...(initialOverrides !== undefined && { drawerOverrides: initialOverrides }),
            ...(handoffValues !== undefined && { handoffValues }),
          };
    const seeded = {
      ...mergeSearchParamsIntoInitial(submittableFields, {
        ...prefillSources,
        renderableFields: layoutFieldNames(synthScreen),
        ...(moneyCurrencyOverrides !== undefined && { moneyCurrencyOverrides }),
      }),
      ...loadedValues,
      // Typed by the user before a returnTo round trip, so it wins over the record.
      ...carriedInput,
    };
    // Prefill is for new records; an empty value of a loaded record is deliberate.
    if (screen.load !== undefined) return seeded;
    return applyEditPrefill(seeded, layoutEditFields(synthScreen), {
      now: serverNowMs(),
      fallbackTimeZone,
      user: currentUser,
    });
  }, [
    currentUser,
    fallbackTimeZone,
    carriedInput,
    submittableFields,
    screen.load,
    screen.urlPrefillFields,
    nav.searchParams,
    synthScreen,
    moneyCurrencyOverrides,
    initialOverrides,
    handoffValues,
    loadedValues,
  ]);
  const derivedInitial = useMemo(
    () => withDerivedValues(initial, screen.derive !== undefined ? screen : undefined),
    [initial, screen],
  );
  return {
    synthEntity,
    synthScreen,
    carriedInput,
    currencyLoading,
    currencyUnresolved,
    loadState,
    aiAssistPayload,
    initial,
    derivedInitial,
  };
}
