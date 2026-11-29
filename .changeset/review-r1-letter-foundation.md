---
"@cosmicdrift/kumiko-bundled-features": patch
---

Letter foundation review fixes: a cancel that lost the race against the handover now answers `letter_state_changed` instead of reporting a cancellation that did not happen, and the poll job warns with a count when the live switch is off while letters are still in flight.

<!-- kumiko-changes
feature: letter-foundation
type: fix
title: Cancel no longer reports success when the handover won the race
detail: If the letter moved to handover between the cancel handler's check and the cancellation, the handler now fails with a state-changed error. The poll job logs a warning with the number of untracked letters when the live switch is off.
-->
