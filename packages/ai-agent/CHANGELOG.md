# @cosmicdrift/kumiko-ai-agent

## 0.431.0

### Patch Changes

- a91c571: "Run without asking from now on" now shows only when a click really stops the asking: the assistant is in edit mode and no step sends something outside, is high-risk or has a consequence.
  
  <!-- kumiko-changes
  feature: ai-agent
  type: fix
  title: "Run without asking from now on" appears only where it works
  detail: The link on a proposal card used to show in approve mode too, where the saved rule has no effect. The turn now carries `alwaysApprovable`, set only in edit mode and only when no step is high-risk, sends something outside or has a consequence. The web chat shows the link only then and only with the edit add-on mounted.
  -->
- 95ce677: The assistant asks for approval before any step that reads an attached file, shows nested id, version and reference values in approval fields, keeps a question it asked from being followed by a proposal, keeps "Run without asking" on a re-checked proposal, still reports finished steps when saving the error note fails, and still offers a held-back step when another message was written at the same moment.
  
  <!-- kumiko-changes
  feature: ai-agent
  type: fix
  title: Approvals and retries in the assistant show everything and lose nothing
  detail: Attachment steps always need approval; approval fields show all written values by record name; finished steps and held-back offers are no longer dropped after a failure.
  -->
- 95ce677: Live dictation is only offered to roles that may start it, a failed final usage booking is retried when the connection closes, shortened file names and record labels stay readable, and the empty result of the template preview record search says that only the 200 newest records are searched.
  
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
- a91c571: The assistant points to "AI providers" while nothing is connected.
  
  <!-- kumiko-changes
  feature: ai-agent
  type: improvement
  title: The assistant leads to AI providers while no provider is connected
  detail: With no connection to choose from, an admin now reads "No AI provider is connected yet." with a button to AI providers instead of the empty standard models screen. `capability-availability` reports `hasConnection` next to a text `noModelSelected` for admins.
  -->
- d9b3cca: Default texts say "credentials" instead of "secrets" and "AI assistant" instead of "agent" in all languages. Keys and routes are unchanged.
  
  German texts say "Wiederherstellungscode" instead of "Recovery-Code", and delivery log and proof call the customer column "Firma".
  
  <!-- kumiko-changes
  feature: secrets
  type: improvement
  title: Screens say "credentials" and "AI assistant" instead of "secrets" and "agent"
  detail: Only texts changed. Apps that want their own word, for tenant too, override the key in their client translations.
  -->
- bea9de4: Erased data reads as "Deleted" in dashboard lists and app rows, a form keeps its input when the reload after undo fails, and streamed tool calls without an index stay apart.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Erased data in dashboard lists and app rows, input after a failed reload
  detail: Hint sentences, reasons, badges, contact and phone texts show "Deleted" instead of the internal marker. When the record cannot be loaded again after undo, typed input stays; an untouched form shows the error. A dictation that breaks off goes into the input but is never sent by itself, even with auto-send on. Parallel tool calls of an OpenAI-compatible server that omits the index no longer mix their arguments. The generated API reference lists each overload once.
  -->
- d9b3cca: Calmer forms and short lists in the browser, and a database search adapter for apps without a search server.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Forms and settings look the same everywhere
  detail: Switch-only settings save at once and offer Undo. An action form without inputs opens as a dialog. Read-only values show as text, destructive actions stand apart from Save, and short lists drop search, filters and columns that say the same everywhere.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: List search can run on the database
  detail: createDatabaseSearchAdapter matches plaintext fields without a search server. Fields with personal data still need the search server.
  -->
  
  <!-- kumiko-changes
  feature: mail-foundation
  type: improvement
  title: Test your mail server and see how the sender looks
  detail: mail-foundation:write:send-test mails the calling admin's own address through the stored settings, limited to 10 per hour, with plain-language reasons. The choices and the sender address field now say who sends and how to add a name.
  -->
  
  A settings mask can carry action buttons; the mail settings have "Send test email".
  The notification pages say at the top whether an alarm reaches you, with one button to try or fix it. New options of the delivery feature: `pushStartsOn` hides phone switches until that date and names it, `audienceNoteKey` adds one sentence about who gets alarms.
  The single switch for marketing mail shows "on" while any marketing type is still on, so switching it off reaches every type and Undo never turns one on.
  
  Existing options: `hidden` and `hideOnNarrow` are fixed per screen, but only the loaded rows say whether a column tells them apart (`onlyWhenDiffering`); a status column must stay even when all rows agree, so this cannot apply to every column.
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [99aa6e6]
- Updated dependencies [ebc9ea7]
- Updated dependencies [251750a]
- Updated dependencies [d9b3cca]
- Updated dependencies [7b8e1b2]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [38cdf97]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [cb2607b]
- Updated dependencies [c6d4c3e]
- Updated dependencies [80c75c0]
- Updated dependencies [565cb98]
- Updated dependencies [565cb98]
- Updated dependencies [65a8ea5]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [4da962c]
- Updated dependencies [0c9a406]
- Updated dependencies [813398d]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [4b79d43]
- Updated dependencies [e7f1751]
- Updated dependencies [87b46ca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e5e8cff]
- Updated dependencies [d9b3cca]
- Updated dependencies [4b79d43]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [bea9de4]
- Updated dependencies [d9b3cca]
- Updated dependencies [251750a]
- Updated dependencies [d9b3cca]
- Updated dependencies [968422d]
- Updated dependencies [e7f1751]
- Updated dependencies [bf9bc78]
- Updated dependencies [598175c]
- Updated dependencies [e5e8cff]
- Updated dependencies [f25c642]
- Updated dependencies [40aaf41]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e33c839]
- Updated dependencies [4d948bf]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [565cb98]
- Updated dependencies [d03a358]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [17c5fe6]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [60cf333]
- Updated dependencies [27202bb]
- Updated dependencies [c6d4c3e]
  - @cosmicdrift/kumiko-types@0.431.0
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-renderer@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
  - @cosmicdrift/kumiko-ai-foundation@0.431.0
  - @cosmicdrift/kumiko-document-designer@0.431.0
  - @cosmicdrift/kumiko-prompt-store@0.431.0
