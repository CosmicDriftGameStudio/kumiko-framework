# Encryption keys from a key manager example

Turns `*_CIPHERTEXT` env values into the plaintext keys your app needs, once at
boot. Use it when an entry point builds crypto providers before `runProdApp`.

The test stands in for Key Manager with a fake `fetch` and throwaway values. It
is a plain function test: resolving keys happens before there is any server.
