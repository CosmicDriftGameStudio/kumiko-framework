---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Sign-in, reset, activation and invitation pages say what is going on in plain words.

- Every password field has a button that shows the typed characters. Choosing a new password takes one field, no confirmation field.
- A link that no longer works leads to one common view with the reason and the next step.
- The invitation mail and page name the inviting person, the company, the translated role and what it allows. A role without a translated name is left out.
- `InviteInfo` and `POST /api/auth/invite-info` additionally carry `role`, `inviterName` and `companyName`; `hasAccount` stays and preselects the form.
- The sign-in links for a forgotten or locked password sit under the password field, the lockout one is always there.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Sign-in, activation and invitation pages in plain words
detail: One view for links that no longer work, one password field with a show button, and invitations name the inviter, company and role. Names of the inviter and the company no longer turn into links in invitation mails.
-->
