Spanish UI and mail copy for Kumiko. Core ships English only; mount this package when the app should show Spanish framework screens.

```ts
import { localeEs } from "@cosmicdrift/kumiko-locale-es";
import { localeEsClient } from "@cosmicdrift/kumiko-locale-es/web";

// server feature list
localeEs();

// createKumikoApp({ clientFeatures: [localeEsClient(), ...] })
```

Web apps can load the texts only when the language is active: use `localeEsOnDemandClient()` from `@cosmicdrift/kumiko-locale-es/on-demand` instead of `localeEsClient()`. React Native stays on `/web`.
