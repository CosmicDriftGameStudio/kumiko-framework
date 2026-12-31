---
status: reference
verified: 2026-12-31
evidence: "packages/bundled-features/src/delivery/template-context.ts; packages/bundled-features/src/delivery/__tests__/delivery-language.integration.test.ts; packages/renderer/src/app/__tests__/row-actions-navigate-filter.test.ts; packages/renderer/src/web/__tests__/row-action-confirm-fields.test.tsx; packages/renderer/src/web/__tests__/param-filter-chip.test.tsx; samples/recipes/screens-nav"
---

# Notification language, filtered targets and row-aware confirm texts

A user reads your warning in their own language, clicks it, sees the list filtered to the affected entry and confirms by name.

| I want | Use |
| --- | --- |
| A message in the reader's language | a `t` parameter in the template |
| A click that opens a filtered list | `filter` on the target |
| A confirm text that names the row | `confirm` with `params` |

## Write the message in the reader's language

```ts illustration source="samples/recipes/delivery-notifications/src/feature.ts#recipient-language" {1}
inApp: (data, { t }) => ({
  title: t("support.ticketAssigned.title", { title: data["title"] }),
  body: (data["description"] as string) || t("support.ticketAssigned.body"),
}),
```

This is the in-app template of your notification; `data` is what you pass to `ctx.notify`. `t` translates a key you declared with `r.translations`.

## Open a filtered list on click

```ts illustration {3}
inApp: (data, { t }) => ({
  title: t("tokens.expiring.title"),
  target: inAppTarget("audit:screen:log-list", undefined, { field: "tokenId", value: String(data["tokenId"]) }),
}),
```

`inAppTarget` comes from `@cosmicdrift/kumiko-bundled-features/channel-in-app`. Return `target` from the template, next to `title`: only a notification without an in-app template reads it from the `data` of `ctx.notify`. The list opens filtered. The user removes the filter with its chip. A row action can do the same:

```ts illustration
{ kind: "navigate", id: "log", label: "app.actions.log", screen: "audit:screen:log-list",
  filter: { field: "tokenId", valueField: "id", labelField: "name" } }
```

## Name the row before a risky action

```ts illustration {1}
confirm: { key: "access.confirmRevoke", params: { name: "displayName" } }
```

The text `Revoke access of {name}?` then names each row.

## Details

<a id="language-per-recipient"></a>

<details>
<summary>Template parameters and how the locale is chosen</summary>

A `templates.inApp` (or `push`) function may take a second parameter, `{ locale, t }`. The delivery service then renders the template once per recipient in that recipient's language.

This sits under `templates` of a notification in [`samples/recipes/delivery-notifications`](../../samples/recipes/delivery-notifications), whose test reads the title as a German and as an English user.

`t` translates a key declared with `r.translations`, with `{placeholder}` interpolation. The locale is resolved in this order: the recipient's `user.locale`, the `locale` passed to `ctx.notify`, the tenant setting `tenant-settings:config:locale` (only when that feature is mounted), the `defaultLocale` option of the delivery service, then `en`. `defaultLocale` is the option of `runProdApp` and `runDevApp`; it never applies while `tenant-settings` is mounted, because that setting's `locale` has its own default (`en`). A failing language lookup or template fails only that recipient's delivery. A template with one parameter is called as before and costs no profile lookup.

</details>

<a id="filtered-target"></a>

<details>
<summary>Filter options, links into other features, facet types and URL</summary>

An in-app notification target takes an optional `filter`: a facet of the target screen, the value to select and, optionally, the text the chip shows.

The bell opens the screen with that filter set. It shows as a chip the user can remove. A field the screen does not declare is ignored without an error.

A navigate row action takes the same option and opens another screen already filtered. `screen` may be the qualified id `<feature>:screen:<id>` of a screen in another feature.

`filter` is `{ field, value }` for a fixed value or `{ field, valueField }` to read the value from the row; `label` or `labelField` sets the chip text, otherwise the chip shows the value. An empty row value sets no filter. It applies to `screen` targets only.

A bundled feature that links into another one, without importing it, sets `optional: true` on the action. When the target feature is not mounted, boot accepts the missing `screen` and the action is not in the schema the client gets, so the row simply has no such button. Without `optional`, a missing target fails boot.

The target list can take the filter in two ways:

- A select, boolean or reference facet (or a filterable field of an `entityList`) selects that option; the usual facet control shows it.
- A projectionList facet `{ field: "tokenId", type: "param", label: "Token" }` is a query parameter without options. The handler's Zod schema must accept `tokenId` (checked at boot); the value is sent as the top-level query key, and the list shows one chip, `Token: Growth team`, whose cross removes it. `param` is for projectionList only.

The filter travels in the URL as `<screen>.f.<field>` and the chip text as `<screen>.fl.<field>`.

</details>

<a id="confirm-text-with-row-fields"></a>

<details>
<summary>Confirm fields: rules and toolbar actions</summary>

`confirm` and `confirmTitle` of a row action accept `{ key, params }`, where `params` maps a placeholder of the translated text to a field of the row, as shown above.

The text `Revoke access of {name}?` then names each row. Values are shown as text, never as markup. A missing field leaves the placeholder empty. Toolbar actions have no row, so they take a fixed text only; a row count in a toolbar confirm is not supported.

</details>
