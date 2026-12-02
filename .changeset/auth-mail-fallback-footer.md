---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Auth mails show the link as text under every button, carry a short reason in the footer, and the two-step verification setup and turn-off codes have their own subject and text.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Mail button with link text, footer reason per auth mail, own two-step setup and turn-off mails
detail: mailButton accepts fallbackText and adds a paragraph with the address under the button, so recipients whose mail client hides the button can still open the link. NotificationTemplateMeta.footerNote (rendered by renderer-mail-html above the card links) is set for the password reset, initial password, unlock, verification, activation, invite, sign-in code, two-step and passkey mails. auth-mfa registers mfa-email-setup-code and mfa-email-disable-code with their own subjects; sign-in keeps mfa-email-code. The activation mail gets a heading. Texts are in en, de, es, fr and it.
-->
