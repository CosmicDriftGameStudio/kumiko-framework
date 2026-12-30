# First tenant production bootstrap example

Creates the first tenant and mails the admin invitations on a fresh deployment.
Use it once per deployment, as a one-off job. Running it again changes nothing.

In an app, `bin/bootstrap.ts` calls it with the same wiring as the API process:

```ts illustration
await bootstrapAcme({ features: appFeatures, kmsSlots, auth: authOptions });
```

The test runs it twice against a real database and reads the sent mails.
