---
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-renderer": minor
---

Settings of screens and widgets that nobody set are gone; their defaults are now fixed, so screens look and behave the same.

<!-- kumiko-changes
feature: types
type: breaking
title: Screen definitions have fewer options
detail: The create button of a list stands in the page header. The footer slot of a wizard stays in the secondary group. typeToConfirm always shows its own input. rowRenderer was never read. The boot rules `entity-list/create-placement-without-create` and `action-form-preview/type-to-confirm-input-field-type`, `-same` and `-not-typeable` are gone with them.
affects: createPlacement, footerPrimary, typeToConfirm.inputField, rowRenderer
migration: `createPlacement`, `slots.footerPrimary` and `rowRenderer`: remove the option. `typeToConfirm.inputField`: remove it together with the form field it named and the handler's check of that field; the form shows a confirmation input of its own.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: Shell, navigation and routing have fewer options
detail: The start workspace is the one with `default: true`, else the first visible one. The language button shows icon and code. The locale prefix in a URL is the locale code. A toast with an action keeps its fixed lifetime.
affects: initialWorkspaceId, resolveDefaultId, resolveActiveWorkspaceId, mainClassName, triggerContent, autoIcon, onTopScreenChange, actionDurationMs, prefixFor, translateFor, storagePrefix, CreateBrowserDraftStorageOptions, defaultScreenTargetEntityId
migration: `initialWorkspaceId`: set `default: true` on the workspace. `resolveDefaultId(visible)` and `resolveActiveWorkspaceId(visible, chosenId)` lose their last argument. `onTopScreenChange`: read the top page from `onStackChange`. `translateFor`: pass a base resolver whose `translate` follows the locale. `mainClassName`, `triggerContent`, `autoIcon`, `actionDurationMs`, `prefixFor`, `storagePrefix` and `defaultScreenTargetEntityId`: remove the option.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: Widgets and primitives have fewer options
detail: Test ids of table rows and cells are always `row-<id>` and `cell-<id>-<field>`. A set in the lightbox always shows its counter. The drawer backdrop is dimmed and never blurred. The first photo slot spans the full row. Charts switch to the narrow height below 768px.
affects: getRowTestId, getCellTestId, showPosition, translateLanguages, narrowBelowPx, positiveTone, negativeTone, backdrop.blurPx, hideSearchBar, featureFirst, labelTestId, valueTestId
migration: Remove the options. A host with its own PDF search controls uses `pagesOnly` instead of `hideSearchBar`; it draws the pages without a toolbar, so page jump and zoom go as well.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: Form controller, live refetch and apex pages have fewer options
detail: Untouched empty fields are always left out of the payload in mode "values". useLiveRefetch always refetches when the search index was updated.
affects: stripEmptySeeds, refetchOnSearchIndexed, preconnects, helperText, minDate, maxDate, leftIcon, rightIcon
migration: Remove the options. `helperText`, `minDate`, `maxDate`, `leftIcon` and `rightIcon` of the headless primitive contracts were never rendered.
-->
