Italian UI and mail copy for Kumiko. Core ships English only; mount this package when the app should show Italian framework screens.

```ts
import { localeIt } from "@cosmicdrift/kumiko-locale-it";
import { localeItClient } from "@cosmicdrift/kumiko-locale-it/web";

// server feature list
localeIt();

// createKumikoApp({ clientFeatures: [localeItClient(), ...] })
```

Web apps can load the texts only when the language is active: use `localeItOnDemandClient()` from `@cosmicdrift/kumiko-locale-it/on-demand` instead of `localeItClient()`. React Native stays on `/web`.
