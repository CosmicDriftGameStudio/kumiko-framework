# WhatsApp webhook and reply example

Takes signed WhatsApp messages from Meta on a webhook and answers them from your own handler.
Every tenant uses its own Meta app and stores its own three secrets.

Use it when your users write to you on WhatsApp. To send notifications over WhatsApp, also set
the `delivery` option, see the guide "WhatsApp".

```bash
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/whatsapp-channel
```

The test runs against an in-memory stand-in for Meta, so no Meta account is needed.
