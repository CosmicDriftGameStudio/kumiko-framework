---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Reporters can write back on a helpdesk request, and the mails name the request.

The reporter's request page shows the status translated.

<!-- kumiko-changes
feature: helpdesk
type: improvement
title: Reporters can write back on their request
detail: helpdesk:write:write-back and the screen helpdesk:screen:write-back add a message with files to the reporter's own request and reopen it. SystemAdmins and Telegram are told. Confirmation and reply mails carry the request subject and, with the new helpdesk option reporterLink, a button to the request.
migration: Generate a migration, read_helpdesk_replies gets the column fromReporter. Set reporterLink on createHelpdeskFeature to get the button in mails. Apps that override the confirmation or reply mail template can use requestSubject and requestUrl.
-->

<!-- kumiko-changes
feature: helpdesk
type: breaking
title: Report a problem is one page with a conversation per report
detail: helpdesk:screen:report-page shows the report form beside the caller's reports. helpdesk:screen:my-request shows one report as a conversation with the field to write back under it; sending a report opens it. The subject is optional, "Bug" is preselected and keys inside the page path are not stored. Replies are signed by the app's team, not by a person. The helpdesk option reportCancelTarget is gone. A projectionDetail writeForm can upload through an actionForm screen (uploadScreen), and a dashboard may embed a form that redirects to the record it created (redirect.idFrom).
migration: Point your menu entry at helpdesk:screen:report-page. Remove reportCancelTarget from createHelpdeskFeature. Set reporterLink to the address of helpdesk:screen:my-request.
affects: createHelpdeskFeature, HelpdeskOptions
-->
