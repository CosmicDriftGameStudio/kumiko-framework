// Default translation bundle for the custom-fields UI. customFieldsClient()
// hangs it into the LocaleProvider as a fallback bundle — apps override
// individual keys via `customFieldsClient({ translations })`.
//
// Keys follow `custom-fields.<area>.<slug>`. `custom-fields.errors.saveFailed`
// is a LOCAL fallback only — server handlers emit generic error i18nKeys
// (errors.unprocessable / errors.notFound via fail* defaults), never a
// custom-fields-specific key; the form prefers the server key when present.

import type { TranslationsByLocale } from "@cosmicdrift/kumiko-renderer";

export const defaultTranslations: TranslationsByLocale = {
  en: {
    "custom-fields.form.createMode": "Save the entity first to add custom field values.",
    "custom-fields.form.save": "Save custom fields",
    "custom-fields.form.saving": "Saving…",
    "custom-fields.form.moneyStoredInOtherCurrency":
      "Stored: {stored}. The field now uses {currency}; a new amount is saved in {currency}.",
    "custom-fields.errors.saveFailed": "Save failed.",
    "custom-fields.errors.changedMeanwhile":
      "Someone else changed a custom field in the meantime. Check the values and save again to use yours.",
  },
};
