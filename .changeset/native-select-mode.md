---
"@cosmicdrift/kumiko-renderer": patch
---

Select mode on the iPhone looks like the system lists and offers one delete.

<!-- kumiko-changes
feature: renderer
type: fix
title: Select mode shows one delete and follows the system look
detail: A list that declares a delete for its rows and for the whole selection showed two delete buttons; now the one of the selection wins on iOS and Android. On iOS the actions float over the foot of the list, rows lose their chevron while selecting, separators start at the text and the count sits in the bar. A playing audio file counts its seconds; a binding passes `positionSeconds` in the player state.
-->
