# Own frontend API client example

`src/client.ts` is a small `fetch` client for your own UI: sign in, run a query,
run a write, and send the CSRF header. Use it when you do not use the bundled
web interface. Serve the UI and `/api/*` from one origin.

`src/feature.ts` is a note list to call.
