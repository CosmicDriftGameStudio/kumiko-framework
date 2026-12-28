---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
---

Sign in with Apple checks its key at start, removing sign-ins waits for a running sign-in, and more error kinds reach the server log.

<!-- kumiko-changes
feature: auth-external-identity
type: fix
title: Unusable Apple key stops the start, identity removal is locked
detail: The server no longer starts with an apple.revocation.privateKey that cannot be read, such as a cut off key or one with literal \n instead of line breaks; the error names privateKey and never prints it. An account claim or erasure now waits for a sign-in or link of the same user, so no identity or session slips past it.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: AWS style error kinds reach the server log
detail: errorKind in the server log now also carries class names with digits (S3Error) and PascalCase codes such as NoSuchKey.
-->
