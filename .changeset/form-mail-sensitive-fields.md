---
"@cosmicdrift/kumiko-framework": minor
---

Boot fails when `mailto` or `fillOnChange` of an action form names a sensitive, write-only or password field.

<!-- kumiko-changes
feature: framework
type: breaking
title: Sensitive fields cannot be mailed or auto-filled
detail: mailto puts its fields into a link for the mail program and fillOnChange writes query answers into its targets; neither accepts sensitive, writeOnly or password-format fields anymore.
affects: apps with an actionForm whose mailto or fillOnChange names a sensitive, writeOnly or password-format field
migration: Boot stops with `form/mailto-fields` or `form/fill-on-change` and lists the fields. In that screen, point mailto `to`, `subject`, `body` and the keys of `fillOnChange.fields` at text or longText fields without `sensitive`, `writeOnly` and `format: "password"`. If the value is not secret, remove that flag from the field; if it is, delete `mailto` or that key of `fillOnChange.fields` (delete `fillOnChange` when no key is left).
-->
