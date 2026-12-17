---
"@cosmicdrift/kumiko-renderer": patch
---

In the native app a phone number or email address on a detail page opens the phone's call or mail app on a tap.

<!-- kumiko-changes
feature: renderer
type: improvement
title: A phone number or email on a native detail page is tappable
detail: On a native `projectionDetail` page a text field with `format: "phone"` or `"email"` and a metric with the `phone` format become a tappable line in the link color, role link, that opens `tel:` or `mailto:`, as the browser draws a link. The page drawn from a tapped list row does the same for a column with the `phone` format. The number is reduced to digits and a leading plus before it is opened, an email address with extra parts (`?cc=`, spaces) stays plain text, and nothing but `tel:` and `mailto:` is ever handed to the system.
migration: None.
-->
