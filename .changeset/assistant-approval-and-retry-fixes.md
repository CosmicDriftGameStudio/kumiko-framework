---
"@cosmicdrift/kumiko-ai-agent": patch
---

The assistant asks for approval before any step that reads an attached file, shows nested id, version and reference values in approval fields, keeps a question it asked from being followed by a proposal, keeps "Run without asking" on a re-checked proposal, still reports finished steps when saving the error note fails, and still offers a held-back step when another message was written at the same moment.

<!-- kumiko-changes
feature: ai-agent
type: fix
title: Approvals and retries in the assistant show everything and lose nothing
detail: Attachment steps always need approval; approval fields show all written values by record name; finished steps and held-back offers are no longer dropped after a failure.
-->
