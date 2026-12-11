---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

Entity text fields with `format: "email"` or `"url"` now use the same check as config keys and the client forms, so an optional field accepts `""` and a whitespace-only value is rejected for every checked format.

<!-- kumiko-changes
feature: framework
type: fix
title: One validity check for checked text formats
detail: Entity fields with format email or url used Zod's own rules, which rejected an empty value on an optional field and differed from config keys. They now share fieldFormatViolation with config and the forms. A whitespace-only value is a violation for email, url, website, iban, bic and vatId instead of passing as empty, so a config key can no longer be saved as blank spaces. Surrounding whitespace around an otherwise valid value is accepted and trimmed before it is stored. Format url now accepts only http(s) URLs and allows up to 2048 characters (the other checked formats stay at 254), on the client and on write alike.
-->
