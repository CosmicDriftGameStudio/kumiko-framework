# WebSocket routes with session auth example

A feature declares a WebSocket endpoint with `r.webSocketRoute`. It sits behind
the same session auth as the rest of `/api/*`.

## What it shows

- `onOpen`, `onMessage` and `onClose` handlers, with the signed-in user in `connect`.
- `maxMessageBytes`: a larger message closes the socket with 1009.
- `maxConnectionsPerUser`: the next connection gets 429.
- A test that serves the app with `Bun.serve` and talks to it over a real socket.

## When to reach for it

Client and server both have to send messages over a while, for example live
dictation. If only the server sends, use a stream handler instead.

## Run the test

```bash
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/websocket-routes
```
