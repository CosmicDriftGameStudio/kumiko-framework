---
"@cosmicdrift/kumiko-renderer": patch
---

The iOS control tests mock the date picker module with its Android export, so the Android control tests no longer fail when they share a process with them.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native control DOM tests independent of file order
detail: Test-only. The `@react-native-community/datetimepicker` mock of the iOS control tests lacked `DateTimePickerAndroid`; in a shared test process the Android control tests then failed with "Export named 'DateTimePickerAndroid' not found", depending on which file loaded first.
-->
