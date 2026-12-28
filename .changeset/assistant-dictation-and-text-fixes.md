---
"@cosmicdrift/kumiko-ai-agent": patch
---

Live dictation is only offered to roles that may start it, a failed final usage booking is retried when the connection closes, shortened file names and record labels stay readable, and the empty result of the template preview record search says that only the 200 newest records are searched.

<!-- kumiko-changes
feature: ai-agent
type: fix
title: Dictation offer, usage booking and text clean-up in the assistant
detail: The transcribe policy respects the role restriction for streaming; file names and labels are no longer cut into broken characters or glued words.
-->

<!-- kumiko-changes
feature: ai-agent
type: fix
title: No recognised words get lost, the microphone stays visible and a cancel is a cancel
detail: Live dictation delivers the words recognised so far when the connection or the quota breaks it off. `VoiceCaptureScreen` marks such a text with `{ interrupted: true }` as second argument of `onTranscript`; an app that saves or sends dictated text at once must let the user check it first. Cancelling during transcription delivers nothing. Hands-free starts again after a failed take. The composer stays on screen in the settings while the microphone or a send is running. A message sent while the history loads, or during a proposal re-check, no longer removes turns. The record search keeps its field after a failed query. The voice screen takes the keyboard focus. "Run without asking" is no longer offered for proposals carrying an attachment. Long lines with unclosed emphasis around links parse in linear time.
-->
