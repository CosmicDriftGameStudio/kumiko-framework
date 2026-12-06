---
"@cosmicdrift/kumiko-renderer": patch
---

Native inputs for date, timestamp, located timestamp, time zone and money.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native date, time and money fields
detail: The native renderer draws date, timestamp, located-timestamp, time-zone and money fields instead of placeholders. On iPhone date and time use the compact system picker through the new `DateTimePicker` entry of `NativeSystemControls`; without a binding the core shows a text field. Money fields take a decimal keypad and store minor units like the web.
-->
