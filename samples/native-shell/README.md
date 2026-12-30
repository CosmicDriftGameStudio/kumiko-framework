# Native iOS and Android shell for your server app

A native iOS and Android app that shows the screens of your running Kumiko server.

A generic native shell: it signs in against a Kumiko server, fetches the schema from `GET /api/schema` and renders the app's screens with the native renderer (`KumikoNativeRoot` from `@cosmicdrift/kumiko-renderer/native`, which also holds the sign-in). It contains no code of the app it shows. Where a native building block is missing it draws a labelled placeholder and reports it: the footer lists the placeholders of the open screen, and a line `KUMIKO_NATIVE_GAPS {"screen":"...","missing":[...]}` goes to the console for a run to collect.

It is the draft of the later template for a Kumiko app's native client and the on-device check for the native layer. This folder is not a workspace member and has its own `node_modules` and `bun.lock`.

`type: "custom"` screens have no native counterpart unless `customScreens` is passed to `KumikoNativeRoot`; this shell registers the two notification screens (`createNotificationScreens`: notification settings and signed-in devices), so any other one shows a placeholder and is reported as `custom:<id>`. The account page lists "Notifications" with the warning hint (`useNotificationsHint`), and the notice for the start page (`NotificationHomeNotice`) sits in the `homeNotice` slot of `KumikoNativeRoot`, at the very top of the start page whatever it shows. `EXPO_PUBLIC_KUMIKO_HAS_ALARMS=1` makes the notification texts speak of alarms (`hasAlarms`). The texts of `channel-push` come from `channelPushClient()`; those of `delivery` come from the server's schema.

## 1. Start a server

Use the server of your own app. If you have none yet, the [Quickstart](https://docs.kumiko.rocks/en/quickstart/quickstart/) creates one: run `bun dev` in the app folder. It listens on `http://localhost:4173` and prints the local admin login.

## 2. Start the shell

You need Bun, and Xcode (iPhone, iPad) or Android Studio (Android).

```bash
git clone https://github.com/CosmicDriftGameStudio/kumiko-framework
cd kumiko-framework && bun install
cd samples/native-shell && bun install
cp app-tokens.example.json app-tokens.json
# iOS Simulator
EXPO_PUBLIC_KUMIKO_SERVER=http://127.0.0.1:4173 bunx expo run:ios
# Android emulator
EXPO_PUBLIC_KUMIKO_SERVER=http://10.0.2.2:4173 bunx expo run:android
```

You see a sign-in screen with the app name. Sign in with a user of your server. Then the app's menu and screens appear, drawn natively. With the Quickstart app, that includes the Tasks list.

- `app-tokens.json` is not checked in. Replace its content with the app's design tokens (`color.light.*`, same shape as the example) to get the app's look.
- `EXPO_PUBLIC_KUMIKO_APP_NAME` is the name shown above the sign-in title; without it `expo.name` from `app.json` applies.
- `EXPO_PUBLIC_KUMIKO_LOCALE` (for example `de`) fixes the language, otherwise the device language applies.
- A phone needs your computer's LAN address instead of `127.0.0.1`, the Android emulator uses `10.0.2.2`.
- The shell needs its own build: Expo Go does not contain the native modules of the iPhone binding (system menu, swipe, haptics, symbols). `bunx expo run:ios` builds and installs the app `rocks.kumiko.nativeshell` once; the generated `ios/` folder is not checked in. After that `bunx expo start` is enough until a native dependency changes.

The shell patches three packages (`patches/`, applied by `bun install` through `patchedDependencies`): `@react-native-menu/menu`, `@react-native-documents/viewer` and `react-native-screens`. What each patch does is in step 1 of `docs/guides/mobile-version.md`. Copy the `patches` folder and the `patchedDependencies` entries along with the template. All three versions are pinned because a patch fits only the version in its file name.

## Device pieces

`device-controls.ts` has separate blocks for Face ID (`expo-local-authentication`), network (`expo-network`) and the file store (`expo-file-system`, `src/file-store-name.ts`). After pulling them in, run `bunx expo install --check` and rebuild the native app. The file store stays out of backups: on Android through `allowBackup: false` in `app.json`, on iOS through `plugins/with-store-outside-backup.js`.

## Tests

Sign-in, sign-out, language choice and workspace rules are tested in the renderer (`packages/renderer/src/native/__tests__`); `bun test src` covers the sample's own code.

## For framework contributors: device runs

The Maestro flows in `.maestro/` check the native layer against the `publicstatus` and `show-pony` apps.

The device run uses the `publicstatus` app with its demo data, on port 4178 (`appConfig.ports.e2e`). Postgres, Redis and Meilisearch come from the framework's Docker compose stack.

From the `publicstatus` folder, start the server the way its `playwright.config.ts` does, without an `.env` file:

```bash
PORT=4178 <env from playwright.config.ts> bun bin/server.ts
```

The environment is `SERVICE_ENV_DEFAULTS` from `@cosmicdrift/kumiko-testing/e2e`, `PLAYWRIGHT_DEMO_ENV`, the `E2E_KMS_ENV` values, `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` and `AI_AGENT_DEV_MOCK=1`. On start the server seeds the admin and the demo data (`bin/seed-demo.ts`).

Then start the shell against it with `EXPO_PUBLIC_KUMIKO_SERVER=http://127.0.0.1:4178 bunx expo start --port 8083`. For the show-pony screenshots (`sp-*` flows) copy `.maestro/sp-app-tokens.json`, the colors of `show-pony/src/theme.ts`. The German Maestro flows expect `EXPO_PUBLIC_KUMIKO_LOCALE=de`, the `sp-*` flows for show-pony expect `en`. The Maestro flows target the app `rocks.kumiko.nativeshell`.

### Run the Maestro flows

The login credentials are Maestro variables, never part of the flow files. Use the demo admin values of that server:

```bash
maestro test .maestro/ps.yaml \
  -e EMAIL="$DEMO_ADMIN_EMAIL" -e PASSWORD="$DEMO_ADMIN_PASSWORD" \
  --debug-output ~/maestro-debug/native-shell
```

`ps-rest.yaml` and `ps-wartung.yaml` run the same way. `ps-incident.yaml` walks the on-call flow: hold and swipe a row, open an incident in a sheet, pick components on a page inside that sheet, post an update, resolve, find the incident in the history. It waits for the success toast, so it needs a publicstatus whose incident forms set `successMessage`. `ps-live.yaml` opens an incident through the API and waits for the list to show it on its own, `ps-toast.yaml` lets a second session win a race so the device's action fails with a toast, and `ps-dark.yaml` takes the same screens with the simulator in dark appearance. Always pass `--debug-output`: without it Maestro writes about 200 MB of logs per run into `~/.maestro/tests`.

The iOS "Save Password?" sheet belongs to another process and is invisible to the view hierarchy, so the flows tap "Not Now" by position (`32%,63%`). Check that point on the device in use.
