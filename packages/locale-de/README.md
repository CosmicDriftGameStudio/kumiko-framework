German UI and mail copy for Kumiko. Core ships English only; mount this package when the app should show German framework screens.

```ts
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";

// server feature list
localeDe();

// createKumikoApp({ clientFeatures: [localeDeClient(), ...] })
```

Web apps can load the texts only when the language is active: use `localeDeOnDemandClient()` from `@cosmicdrift/kumiko-locale-de/on-demand` instead of `localeDeClient()`. React Native stays on `/web`.
