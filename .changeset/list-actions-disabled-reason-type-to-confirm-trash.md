---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Row and header actions explain why they are disabled, destructive actions can ask for a typed confirmation, and an entityList can show a trash. All opt-in.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Actions take disabledReason and typeToConfirm, entityList takes a declarative trash
detail: A rowAction or header action (not a toolbar action) takes `disabledReason` (an i18n key, only valid together with `disabled`) shown as tooltip and accessible description while the action is disabled. A row, toolbar, header or bulk action with `confirm` takes `typeToConfirm`: `{ field }` (row actions: the row's value of that field) or `{ value }` (the only form for toolbar and bulk actions); the confirm dialog gets an input and the confirm button stays locked until the input matches exactly. An entityList takes `trash: {}` on a softDelete entity: a toolbar chip "Trash" lists only the deleted rows (server-side `onlyDeleted`, search is off in that view), the row action becomes "Restore" (the entity's restore verb), and the view shows the tenant's soft-delete period (`soft-delete:config:grace-days`, default 30) as "Permanently deleted after N days": the list query returns it as `retentionDays` with `onlyDeleted`, and the framework's cleanup job forgets the rows after that period. Boot fails for disabledReason without disabled, typeToConfirm without confirm, `{ field }` on a toolbar or bulk action, and trash on an entity without softDelete. The disabledReason and typeToConfirm checks also cover section actions (relatedList rowActions and toolbarActions, section `actions`, field actions). Boot also fails for a bulk action that points at a row action with typeToConfirm and sets none itself (set `confirm` and `typeToConfirm: { value }` on the bulk action), and for typeToConfirm on a bulk action that opens a form screen. Custom native primitives must render the new DataTableRowAction.disabledReason, DataTableRowAction.typeToConfirm and DialogProps.typeToConfirm themselves.
-->
