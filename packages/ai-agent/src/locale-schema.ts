import * as z from "zod";

// A locale lands verbatim in the system prompt and as `ctx.locale` of app handlers, and may derive from
// member-editable data. Only language, optional script and optional region: BCP 47 variants and
// extensions are free-form words of 5 to 8 characters, so `en-ignore-prior-rules` would be structurally valid.
export const LANGUAGE_SCRIPT_REGION = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?$/i;

export const localeSchema = z.string().regex(LANGUAGE_SCRIPT_REGION).max(35);
