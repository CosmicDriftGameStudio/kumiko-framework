---
"@cosmicdrift/kumiko-bundled-features": patch
---

The team list can be narrowed to single members with a `userId` filter (`eq` or `in`) and sorted by display name; rows without a name or email sort last. Without a search and without sorting by email or name, it decrypts only the visible page instead of every member.

<!-- kumiko-changes
feature: tenant
type: improvement
title: The team list decrypts only the members it shows
detail: `tenant:query:team:list` used to decrypt the email and name of every member on each call, which took minutes in a tenant with a few thousand members. It now decrypts only the rows of the requested page unless a search or a sort by email or display name needs all names. A `userId` filter (`eq` or `in`) reads only those memberships and leaves out invitations, so a detail view decrypts one person. Sorting by `displayName` is new. Rows without an email or name (pending invitations, members without a name) now sort last in both directions, as rows without a last-seen time already did. No change is needed in apps.
-->
