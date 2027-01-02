---
status: reference
verified: 2026-12-11
evidence: "packages/renderer/src/native/capabilities.ts, packages/renderer/src/native/kumiko-native-root.tsx, system-controls.ts, control-contract.ts, gaps.ts, kumiko-native-app.tsx; packages/renderer/src/native-ios/index.ts, native-android/index.ts; packages/types/src/screen-custom-config.ts, screen.ts, select-field.ts, screen-entity-list.ts, nav.ts, action-intent.ts, screen-dashboard.ts; packages/cli/src/commands/native-screen-gaps.ts; packages/guards/src/guard-native-parity.ts; samples/native-shell; samples/recipes/list-table-options; samples/recipes/screens-nav"
---

# Kumiko mobile version

Your Kumiko app gets a native iPhone, iPad and Android app from the server you already run. You do not write a second app.

```bash {8}
# use the version your server app has in package.json
git clone --depth 1 --branch @cosmicdrift/kumiko-framework@0.432.0 \
  https://github.com/CosmicDriftGameStudio/kumiko-framework
cd kumiko-framework && bun install
cd samples/native-shell && bun install
cp app-tokens.example.json app-tokens.json
# iOS Simulator, server on the same machine
EXPO_PUBLIC_KUMIKO_SERVER=http://127.0.0.1:4173 bunx expo run:ios
# Android emulator
EXPO_PUBLIC_KUMIKO_SERVER=http://10.0.2.2:4173 bunx expo run:android
```

The simulator or emulator now shows your app's lists and forms. No phone or cable is needed. You need Xcode for iPhone and iPad, or Android Studio for Android. The template is [`samples/native-shell`](../../samples/native-shell/).

<img src="/screenshots/native/list/ios.png" alt="Guest list of the show-pony example app on an iPhone" width="240">

## What works without app code

| Works | Needs your work or is missing |
| --- | --- |
| Lists, forms, settings, dashboards, action forms, row actions | Your `type: "custom"` screens need a native component |
| File and image fields, audio recording, push | Setting up a second sign-in factor works on the web only |
| | Capturing data without network needs a hand-built screen and your own sender |

## Try it on your phone

Connect the phone by cable and use your server's LAN address.

```bash
EXPO_PUBLIC_KUMIKO_SERVER=http://192.168.1.20:4173 bunx expo run:ios --device
# Android: the same with run:android --device
```

## From the app to a native app

1. Copy `samples/native-shell` into your repository, without the build folders. Keep `patches/` and `patchedDependencies`.

     ```bash
     # in the folder that holds kumiko-framework
     rsync -a --exclude node_modules --exclude ios --exclude android kumiko-framework/samples/native-shell/ my-mobile-app/
     cd my-mobile-app && cp app-tokens.example.json app-tokens.json
     ```

     Outside the framework checkout you also have to change `package.json` and `metro.config.js`, see below.
2. Set `EXPO_PUBLIC_KUMIKO_SERVER` to your server's base URL.
3. Put your colors into `app-tokens.json`.
4. Add your icon keys to `src/symbol.tsx`. An unknown key draws nothing.
5. Keep or replace the device functions in `device-controls.ts`.
6. Run `bun install` in the copy, then `bunx expo run:ios` once. After that `bunx expo start` is enough until a native dependency changes.

## Ship to the stores

It is a normal Expo release with your own Apple and Google developer accounts. Check these before the first release build:

- Set `EXPO_PUBLIC_KUMIKO_SERVER` to the public `https` address of your server. The value is built into the app.
- `.gitignore` lists `app-tokens.json`, and the app imports that file. A cloud build that skips ignored files fails without it, so remove the entry in your own app.
- `App.tsx` contains the help address `mailto:support@example.com`. Replace it.
- A copy outside the framework checkout needs the `@cosmicdrift/*` packages in its `package.json` (step 1).

## Use your own screens

Every custom screen says what the phone does with it.

```ts illustration {7}
r.screen({
  id: "audit-log",
  type: "custom",
  renderer: { react: { __component: "AuditLogScreen" } },
  // "web-only": the native app shows an "open in the browser" page on purpose.
  // "implemented": the app registers a native component in customScreens.
  native: "web-only",
});
```

For a native screen, set `native: "implemented"` and register the component in `customScreens`. See [system cells](./mobile-custom-screens.md).

## Save entries without network

A hand-built screen can hand an entry to the outbox. The app stores it on the device and sends it when the network is back.

## Details

<a id="what-the-shell-draws"></a>

<details>
<summary>What the shell draws</summary>

The shell signs in against your server, fetches the schema and builds menu and screens from it. It contains no code of your app. A file field that accepts `m4a`, `audio/mp4` or `audio/*` records audio. Where a native building block is missing, the shell draws a labelled placeholder and reports the gap (see [Checking gaps](#checking-gaps)).

</details>

<details>
<summary>Setup steps in full: copying the template, package versions, Metro config, environment variables, device functions</summary>

1. **Copy the template.** `samples/native-shell` is the Expo template. Copy it into your app's repository or into one of its own, without the build folders. Keep `patches/` and `patchedDependencies`.

     ```bash
     # in the folder that holds kumiko-framework
     rsync -a --exclude node_modules --exclude ios --exclude android kumiko-framework/samples/native-shell/ my-mobile-app/
     cd my-mobile-app && cp app-tokens.example.json app-tokens.json
     ```

   - It is not a workspace member and has its own `node_modules`.
   - Inside the framework checkout, `metro.config.js` takes the `@cosmicdrift/*` packages from that checkout. In a copy elsewhere, change two files. Add the packages to `dependencies` in `package.json`, in the same version as your server app, then run `bun install`:

     ```json
     "@cosmicdrift/kumiko-bundled-features": "0.432.0",
     "@cosmicdrift/kumiko-locale-de": "0.432.0",
     "@cosmicdrift/kumiko-locale-es": "0.432.0",
     "@cosmicdrift/kumiko-locale-fr": "0.432.0",
     "@cosmicdrift/kumiko-locale-it": "0.432.0",
     "@cosmicdrift/kumiko-renderer": "0.432.0"
     ```

     And replace the content of `metro.config.js`:

     ```js
     const { getDefaultConfig } = require("expo/metro-config");

     const config = getDefaultConfig(__dirname);

     // The PDF viewer of the web renderer never runs on a phone, and Hermes cannot compile pdfjs-dist.
     config.resolver.resolveRequest = (context, moduleName, platform) =>
       moduleName.startsWith("pdfjs-dist")
         ? { type: "empty" }
         : context.resolveRequest(context, moduleName, platform);

     module.exports = config;
     ```
   - [show-pony](https://github.com/CosmicDriftGameStudio/show-pony) is a complete public example: server, web app and, in `apps/mobile`, the native app built from this template with the published packages.
2. **Point it at your server.** Set `EXPO_PUBLIC_KUMIKO_SERVER` to the server's base URL. A phone needs the LAN address of the machine instead of `127.0.0.1`. The Android emulator reaches the host as `10.0.2.2`. `EXPO_PUBLIC_KUMIKO_APP_NAME` sets the name above the sign-in title (default: `expo.name` in `app.json`). `EXPO_PUBLIC_KUMIKO_LOCALE` fixes the language (default: the device language).
3. **Give it your design.** Copy `app-tokens.example.json` to `app-tokens.json` and put your colors under `color.light.*` and, optionally, `color.dark.*`. How the colors are used is in [Design details](#design-details).
4. **Provide the symbols.** The template's `src/symbol.tsx` turns the icon keys into SF Symbols (iOS) or Material symbols (Android). A key the table does not know draws nothing.
5. **Wire the device functions.** `device-controls.ts` fills the `NativeSystemControls` interface with Expo modules: secure storage for the session token, document and image picker, share and open file, clipboard, audio recording, push, and the [device pieces](#device-pieces-in-the-template).
   - Every entry is optional. The core draws its own fallback for a missing one.
   - With `push` set, the app asks for the notification permission right after sign-in. Pass `pushRoles` to `KumikoNativeRoot` when only some roles receive notifications.
   - If you do not use Expo, implement the same interface with your own modules.
6. **Build and run.** The shell needs its own build because Expo Go lacks the native modules of the iPhone binding. `bunx expo run:ios` builds and installs it once. After that `bunx expo start` is enough until a native dependency changes.

The root component is small:

```tsx illustration
import { KumikoNativeRoot } from "@cosmicdrift/kumiko-renderer/native";

<KumikoNativeRoot
  serverUrl={SERVER_URL}
  appName={APP_NAME}
  appTheme={APP_THEME}
  translations={TRANSLATIONS}
  systemControls={SYSTEM_CONTROLS}
  customScreens={{ report: ReportScreen }}
  onGapLine={logGapLine}
/>
```

The props not shown: `extensionSections` (native components for app-specific form sections, by `__component` name), `locale`, `showGaps`. See `KumikoNativeRootProps` in `packages/renderer/src/native/kumiko-native-root.tsx`.

</details>

<details>
<summary>Publishing: Expo guides and what the template already has</summary>

Publishing is a normal Expo app release. Kumiko adds no build or upload step of its own. Follow the Expo guides to [build your project](https://docs.expo.dev/deploy/build-project/) and to [submit it to the app stores](https://docs.expo.dev/deploy/submit-to-app-stores/). You need your own Apple and Google developer accounts.

| `samples/native-shell` has | You add |
| --- | --- |
| `app.json` with name, slug, bundle identifier and Android package (`rocks.kumiko.nativeshell`) and version `0.0.0` | Your own name, identifiers and version |
| Camera, photo, microphone and Face ID permission texts, in German | Your own texts in your language |
| Config plugins and package patches, but no app icon and no splash screen | App icon and splash screen |
| Local builds with `expo run` | `eas.json`, signing and push credentials |
| Nothing for the store pages | Store listing, screenshots and privacy information |

</details>

<a id="what-your-app-declares"></a>

<details>
<summary>Declarations that make lists and the start page nicer</summary>

The shell works from the schema, so a few declarations make the lists and the start page better. All are ignored by the web.

| Where | Declaration | Effect on the device |
| --- | --- | --- |
| Select field | `optionIcons: { value: "icon-key" }` | Symbol beside the status |
| List column | `cardTitle: true`, `cardTime: true`, `cardBadge: true` | Title, time and badge of a row card instead of the first fitting column |
| Row action, bulk action | `intent` | Placement and color of the action: finishing actions green, destructive red; without it the id or `style: "danger"` decides (`resolveActionIntent`) |
| Nav entry | `home: true` | Start screen of the native shell; the first visible entry in menu order wins |
| Dashboard stat, list panel, stat-group panel | `iconKey` | Symbol on the tile or panel |
| `select` or `reference` form field | `emptyLabel` | Own text for "nothing chosen" (checked at boot, shown on web and native) |
| Column of `actionForm.preview.list` | `type: "select"` with `options` (label and tone) | A raw status key shows as a translated label with a tone, e.g. a timeline of updates |
| List column | `format` | Money, date, number and so on in the cell, as on the web |
| List column or detail field with a React cell | `renderer: { react: { … }, native: { format: "file" } }` or `"image"` | The web keeps its component; the app draws the file row or the picture, a tap opens it |
| Any action | `typeToConfirm` | iPhone: system prompt with a text field, a wrong word asks again; Android: dialog whose button stays locked until the word matches |

Lists and columns also do this:

- A list column with `hint` or `emphasis` (the card's "to do" sentence) shows its sentence in full, up to two lines, in its own line under the name and above the other details; a column with a tone declared on its hint colors it, and an empty sentence draws no line.
- Lists also get sections per first letter when sorted ascending by the title column, named filters as a segmented control above the rows (iOS, two or three choices; longer ones go into the filter button) or chips (Android), and a filter and "..." menu in the navigation bar.
- None of this needs a declaration.
- As soon as a list has a date range, a number range or a facet with server search, the same filter button opens a sheet with all filters instead of the menu.
- Dimmed, struck-through and filled rows and cell editors follow the same declarations as on the web.

The sample `samples/recipes/list-table-options` shows `optionIcons`, `cardTitle`, `cardBadge` and `intent` in a tested feature; `samples/recipes/screens-nav` shows `home`.

</details>

<a id="hand-built-screens"></a>

<a id="app-specific-sections"></a>

<details>
<summary>Custom screens, app-only pages and app-specific form sections</summary>

Every `type: "custom"` screen declares what the native app does with it (see [Use your own screens](#use-your-own-screens)).

`kumiko check` warns for each custom screen that declares neither value (`findUndeclaredNativeScreens`). In development the native app also reports a screen that has no native component and did not declare `web-only`. Register your native component by screen id in `customScreens`, built from the native renderer.

A page only the phone app has, such as a "New report" page with the camera, needs no screen on the server. Pass it in `appScreens` on `KumikoNativeRoot` or `KumikoNativeApp`, keyed by its short screen id (`appScreens={{ "new-report": NewReportScreen }}`), and open it with `nav.navigate({ screenId: "new-report", entityId })`. It stays out of the menu, the search and the plus menu, opens with a stored schema without network too, and takes its title from the translation key `screen:new-report.title` in the app's `translations`. A server screen with the same id wins, and development builds warn once.

**App-specific sections**

An app-specific part of a declarative screen needs a native component under its `__component` name in `extensionSections`. This covers form sections, the form footer, all form slots, a list header and dashboard panels. Without a component the shell hides the part, with its heading, and reports a gap. If the part only needs a note on the phone, set `native: { hint: "<i18nKey>" }` on its component pair: the shell then draws the translated text as a footnote.

The bundled notes history ships a read-only native section: mount `NativeNotesSection` from `@cosmicdrift/kumiko-bundled-features/notes-history/native` as `extensionSections={{ [NOTES_SECTION_EXTENSION_NAME]: NativeNotesSection }}` and add its `defaultTranslations` as a fallback bundle. It lists the notes of the open record, newest first, with author, date and time and the full text.

</details>

<a id="shell-options"></a>

<details>
<summary>Shell options: menu, account page, sign-in, plus button, hidden screens</summary>

- `accountEntries`: screens the account page lists above "Sign out", for example profile and privacy center. The account page also holds the workspace switch; the sign-in row at the top of the start page links to it.
- `webUrl`: address of the web app, where "Open on the web" leads (default: `serverUrl`). The shell opens `<webUrl>/[workspace/]<short-id>`. If the web app is mounted under a path prefix, put the prefix into `webUrl`; the schema carries none.
- Menu entries of web-only screens show a grey "On the web".
- `createAudioPlayer` (optional, in `NativeSystemControls`): playback behind the audio file row (play, pause, duration). Without it the row has no play button. The Expo template implements it with `expo-audio`.
- `accountActions`: sign-up, password reset and account unlock on the sign-in. Each is off unless set, and needs its `/api/auth` route on the server.
- `signedOutHome`: a component shown instead of the sign-in while nobody is signed in, for an app that offers something without an account. It gets `openSignIn`; the sign-in then links back.

  ```tsx illustration
  function Welcome({ openSignIn }: SignedOutHomeProps) {
    return <NativeButton onPress={openSignIn}>Sign in</NativeButton>;
  }
  // <KumikoNativeRoot signedOutHome={Welcome} … />
  ```
- `links`, `appVersion`: legal pages (https only) and the version on the sign-in and the account page.
- `hiddenScreens`: qualified screen names left out of menu, search and plus menu. Display only, no access rule.
- `visibleScreens`: an allow list of qualified screen names; when set, only these stay in menu, search and plus menu, and `hiddenScreens` still removes on top. Display only, no access rule. A workspace whose menu both leave empty drops out of the workspace choice on the account page; with one workspace left the choice disappears.
- `homeCreateEntries`: the start page's plus (iOS header button, Android floating button) as a list of `{ screenId, label, iconKey? }`, by short screen id, also of an `appScreens` page; `label` is an i18n key or plain text. Set, it replaces the entries derived from the lists: an empty list shows no plus, a single entry opens on the first tap without a menu. An entry whose screen does not exist or whose `access` the user lacks is left out. `hiddenScreens` and `visibleScreens` do not apply here: the app names these entries on purpose. Unset, the plus stays as before.
- Dashboard panels take `hideOnNarrow: "web"` to hide on a narrow web window only; the native start page still shows them. `true` hides on both.
- Hand-built screens reach the device through `useSystemControls`, `useNativeFileServer` and `AudioRecorderSheet` from `@cosmicdrift/kumiko-renderer/native`: camera and library (`pickImage`), recording (`startAudioRecording`) and upload with the session token (`useNativeFileServer().upload`).
- `biometrics`, `network` and `fileStore` (optional, in `NativeSystemControls`): biometric confirmation with the device passcode as fallback, online state with a change listener, and private app storage that survives a restart and stays out of device backups. The binding supplies them; without one the entry is missing and the app has to cope.
- Two-factor sign-in: the shell asks for the code and offers the recovery code. Setting up the second factor is web only; the shell shows a page with "Set up on the web".

</details>

<a id="slow-or-missing-network"></a>

<details>
<summary>How the app behaves on a slow or missing network</summary>

- A query (`/api/query`, `/api/query-batch`) the server leaves unanswered for 20 seconds ends as a network error, so the list or detail page shows its error text and "Try again" instead of loading forever.
- Writes, `/api/batch`, file transfers and the live stream have no time limit: a write may have arrived.
- When the network is gone and earlier answers are still on screen, lists, detail pages and the start page keep showing them with one quiet line on top, "No connection, as of 8:12", and "Try again"; on the start page that is one line for all tiles, taken from the oldest affected answer, and "Try again" reloads every affected query.
- Without an earlier answer the error text stays.
- A start page or dashboard queries nothing while it stays open, so pulling it down reloads all its queries (the figures and the menu counters), and so does coming back to the app from the background; that is what shows the line when the app is opened without network.
- The menu counters and list totals of the start page keep their last number without network and fall under the same line.
- A custom panel takes part in the reload by passing its query's `refetch` to `useRegisterRefetch` (exported from `@cosmicdrift/kumiko-renderer/native`).
- The status card shows the time of the latest answer, also when the figures did not change.
- A read-only field whose renderer names a React cell for the web and `native: { format: "file" }` draws the file line on the phone, with a tap that opens the preview, because the phone registers no React cells; without a `native` branch it keeps showing the plain value.

</details>

<a id="staying-signed-in-and-app-lock"></a>

<details>
<summary>Staying signed in and app lock</summary>

- With `secureStorage` the shell keeps the session across restarts.
- Right after a sign-in with password, second factor or sign-up it asks the server for a device secret (`POST /api/auth/session/device`) and stores it beside the token, together with the session id and the user.
- The session token itself lives eight hours; when the stored token has expired at start, or less than an hour is left as the app comes back to the foreground, the shell renews it with the secret (`POST /api/auth/session/renew`).
- A request, a file upload or the live stream refused while the app is open renews once and tries once more with the new token; parallel refusals share one renewal, and lists keep updating.
- The new secret is written before the new token.
- A refused renewal, or a refusal again right after a renewal, ends the session and shows the sign-in; no network or a server error never does, and an upload then fails as not sent so the outbox tries it again.
- After 30 days the server session ends and the password is needed again.
- A server without these routes keeps the old behaviour: the token alone, sign-in again when it expires.

- At a start without network the app opens from the stored user, and the first answer of the server brings the current roles.
- Signing out revokes the session on the server, with a renewed token if the current one has expired, and deletes token and secret; without network only the device forgets them, and the server session ends on its own date; each server address keeps its own entries.
- `onSignedOut` on `KumikoNativeRoot` runs when the person signs out, also from the lock page, never when the server ended the session: the place to delete what the app stored on the device itself.
- A throw or a rejected promise there is logged and does not stop the sign-out.

`appLock: { afterSeconds }` on `KumikoNativeRoot` adds a lock on top, provided the binding supplies `biometrics` and the device has Face ID, fingerprint or a passcode:

- At a start with a stored session, and when the app returns after at least `afterSeconds` in the background, a lock page with the app name and "Unlock" covers the app and the system prompt opens by itself. Cancelling leaves the page with "Unlock" and "Sign out"; on a device without biometrics and passcode a stored session never opens: the shell signs out and asks for the password.
- Whenever the app leaves the foreground an opaque cover hides it, so the app switcher shows nothing; coming back sooner than `afterSeconds` only lifts the cover.
- Cover and lock page sit in a layer above everything the system presents, so an open sheet or the photo viewer is covered too: `iosSystemControls` and `androidSystemControls` bring it as `LockOverlay` (`FullWindowOverlay` of `react-native-screens` on iOS); a binding without it draws a plain view over the screen. Locking closes the keyboard.
- A system question (`Alert`, the Android dialog) that is open when the lock engages is drawn by the system in a window of its own above the lock page, and JS cannot close it. Its confirming button does nothing after the lock engaged: the core questions do this by themselves, and an app wraps the confirming button of its own `Alert.alert` with `untilLocked(run, onSkipped)` (exported from the native entry point). A short absence that only covers the app does not count.
- The app stays mounted and hidden from screen readers behind the lock: half-written input remains, and a tapped notification opens its screen after unlocking.
- Right after a sign-in there is no lock. Without the prop there is no lock and no cover.

On Android the cover comes with the `background` state, which can be after the system took the app switcher picture; an app that must hide its content there too sets the window's secure flag in its binding.

</details>

<a id="capturing-without-network"></a>

<details>
<summary>The outbox: senders, retries, failed entries and a full example</summary>

A hand-built screen that records something in a place without reception hands it to the outbox instead of the server. With `fileStore` in the system controls, `useOutbox().enqueue({ kind, payload, files })` copies the files into private app storage, writes the entry last and resolves once it is stored (pass `title`, the start of the entry's text, so the list names it and not just its kind); the user can leave the screen at once. Without `fileStore` it rejects with `OutboxUnavailableError`.

- The app supplies one sender per `kind` through `outboxSenders` on `KumikoNativeApp`.
- The outbox sends one entry at a time, the oldest first, and only those of the signed-in user in the tenant of the session; an entry is never sent to another tenant, even for the same person.
- It tries again when an entry is added, when the network returns, when the app comes to the foreground and after a sign-in, and while the app stays open and online after 5, 15, 30 and 60 seconds, then every minute.
- No network, a 5xx and a 429 are retried, never marked failed.
- Each entry gets one try per round, so an entry the server keeps refusing or a failed one never holds back the younger ones; only a missing connection ends the round early.
- A sender reports that with `{ retry: true, noNetwork: true }`, which `outboxOutcomeOfError` sets for you.
- A request that was cut off (the server hung, the connection dropped, the query timeout ended it) is sent again with the usual waiting times and the list says "No connection to the server"; younger entries are not held back, and an entry cut off five times is listed as not sent ("The server did not answer several times. Please send it again."); only a 4xx answer or a sender that throws something else marks the entry as not sent.
- On the iPhone the list is a grouped list, and a failed entry swipes to "Send again" and "Delete".

```tsx illustration
import { type OutboxSender, outboxOutcomeOfError } from "@cosmicdrift/kumiko-renderer/native";

type InspectionProgress = { readonly photoFileId?: string };

const sendInspection: OutboxSender = async (item, { dispatcher, fileServer, saveProgress, storedFile }) => {
  const progress = (item.progress ?? {}) as InspectionProgress; // your own JSON from the last attempt
  let photoFileId = progress.photoFileId;
  const photo = item.files.find((file) => file.role === "photo");
  if (photoFileId === undefined && photo !== undefined) {
    const file = await storedFile(photo);
    if (file === undefined) return { failed: "inspection.photoMissing" };
    photoFileId = await fileServer.upload(file, { entityType: "inspection", entityId: item.id, fieldName: "photo" });
    // Stored before the write: an app closed right here does not upload the photo twice.
    await saveProgress({ photoFileId });
  }
  const result = await dispatcher.write(
    "inspections:write:inspection:create",
    { id: item.id, ...(item.payload as object), photoFileId },
    { requestId: item.id },
  );
  return result.isSuccess ? "sent" : outboxOutcomeOfError(result.error, item.id);
};

<KumikoNativeApp outboxSenders={{ "inspections.inspection": sendInspection }} {...rest} />;
```

- Use `item.id` as the record id and as `requestId`.
- The server keeps a `requestId` for a few minutes only, so a record id the create handler refuses a second time is what keeps an entry that comes back after hours from arriving twice.
- Pass that id to `outboxOutcomeOfError` as well: the refusal then counts as sent, because the first attempt arrived and only its answer was lost.
- Call `saveProgress` after each step that must not repeat; it is stored before it resolves and survives a restart.
- A thrown upload error counts as a retry when the network or server is at fault, other throws mark the entry failed.

- While offline a quiet line at the top shows "No connection" and how many entries wait; tapping it lists them with time and state, and failed ones offer "Try again" and "Delete". The list names an entry by translating its `kind`, so add the kind as a translation key.
- An expired session keeps the entries; they go out after the same user signs in again. Another user, or the same person in another tenant, never sees or sends them. Signing out with entries waiting asks one question with their count and deletes them after a yes; signing out on the lock page asks nothing and keeps them for that person, because whoever holds the phone there has not shown who they are.
- The app schema is cached per server, user and tenant in `fileStore`. A start without network opens the cached schema and loads the current one when the network returns; on a weak connection the cached schema opens after 3 seconds while the request goes on. A refused session (401, 403) never falls back to the cache. Signing out deletes it.
- A session restored at a start without network is needed for any of this; without `secureStorage` the app shows the sign-in.

</details>

<a id="design-details"></a>

<details>
<summary>Design: tokens, iOS system look or brand look, package patches</summary>

The shell reads `app-tokens.json`, which is not checked in.

- `src/theme-from-tokens.ts` maps the tokens to the framework colors (`bg`, `surface`, `surfaceMuted`, `fg`, `fgMuted`, `primary`, `primaryFg`, `tint`, `tintFg`, `lineStrong`, `lineSoft`).
- `tint` and `tintFg` are optional and set the accent of main actions. Without `tint`, a coloured `primary` is the accent and a neutral one gives way to the platform's system blue.
- Without a `color.dark` block the theme is light only.
- `nativeLook` decides how much of the theme reaches iOS. `"system"` (the default) means the system font (SF Pro) and the system colors (grouped grey background `#F2F2F7`, white cells, true black with `#1C1C1E` cells in dark mode, system red, orange and green for statuses). Only the tint (`tint`, else a coloured `primary`) and the radius come from the app, so fonts and background colors of the theme are ignored there.
- `"brand"` takes fonts, colors, edged cards and main buttons from the theme.
- The navigation bar has no background of its own on iOS, so the scroll-edge effect of iOS 26 applies. Android keeps the theme's colors and fonts either way.
- If your app already has an `AppTheme`, pass it as `appTheme` instead.

The template patches packages (`patches/`, `patchedDependencies`). The patches give the held row its preview card on the iPhone, let the photos of one field be swiped through in the system preview with its close button visible, and hang the filter sheet at the filter button on the iPad. Without the `react-native-screens` patch that sheet opens in the middle of the screen. A patch fits exactly the version in its file name, so renew it when you update the package.

</details>

<a id="iphone-ipad-android"></a>

<details>
<summary>Differences between iPhone, iPad and Android</summary>

- All three run the same core; each binds its own system elements through the control contract (`packages/renderer/src/native/control-contract.ts`), and a guard checks that every binding covers the meanings it should.
- The iPhone binding (`@cosmicdrift/kumiko-renderer/native-ios`) brings the system menu, swipe on rows, haptics, the segmented control and the compact date and time picker.
- The iPad uses the same binding plus `iosSplitControls`, a system split view with sidebar and detail column; without it the core draws two columns itself.
- The iPad sidebar needs the `with-split-view.js` config plugin of the template.
- The Android binding (`@cosmicdrift/kumiko-renderer/native-android`) brings swipe on rows, a Material switch, the Material date and time picker and haptics; the template's `with-material3-theme.js` plugin sets the Material 3 theme these dialogs need.
- `device-controls.ts` picks the binding by `Platform.OS`.

</details>

<a id="checking-on-the-device"></a>

<a id="checking-gaps"></a>

<details>
<summary>Checking on the device and finding gaps</summary>

The template's Maestro flows live in `samples/native-shell/.maestro` and target the app `rocks.kumiko.nativeshell`. The README next to it describes starting a server, the shell and a flow:

```bash
maestro test .maestro/ps.yaml \
  -e EMAIL="$DEMO_ADMIN_EMAIL" -e PASSWORD="$DEMO_ADMIN_PASSWORD" \
  --debug-output ~/maestro-debug/native-shell
```

Credentials are Maestro variables, never part of a flow file. Always pass `--debug-output`, otherwise Maestro writes about 200 MB of logs per run into `~/.maestro/tests`. The flows there belong to the publicstatus demo; write your own for your app's screens.

**Checking gaps**

In a development build (`__DEV__`) the footer of an open screen lists its placeholders (`showGaps` overrides this; release builds hide it), and the shell writes a line `KUMIKO_NATIVE_GAPS {"screen":"...","missing":[...]}` per screen through `onGapLine`. A custom screen without a native component shows up as `custom:<id>`. Collect these lines during a walk through your app to see what is left.

The full list of what works natively and what is web only, by what you write in the schema, is `NATIVE_CAPABILITIES` in `packages/renderer/src/native/capabilities.ts`. A test requires a row for every screen type, every field type and every gap the app reports. Other schema options are added by hand.

For the framework itself, `.kumiko-native-parity-baseline.json` lists the web primitives that have no native binding. The list may only get shorter (`guard-native-parity`).

</details>

<a id="device-pieces-in-the-template"></a>

<details>
<summary>Face ID, network, file store and recording in the template</summary>

`device-controls.ts` of the template contains Face ID, network and file store as three separate blocks; copy a block as it is together with the packages named in its header.

- **Face ID and passcode (`biometrics`)** needs `expo-local-authentication`, the plugin entry of the same name and `NSFaceIDUsageDescription` in `app.json` (the template has both). It is available when biometrics or a device passcode is set. Cancelling, a failed attempt and a lockout answer "cancelled" so the lock page stays; only a device with neither biometrics nor passcode answers "unavailable".
- **Network (`network`)** needs `expo-network`. An unknown state counts as online, because a send that fails is retried anyway.
- **File store (`fileStore`)** needs `expo-file-system` and `src/file-store-name.ts`. It keeps files in its own folder under the document directory, accepts only plain file names (no separators, no dot at the start) and replaces a file by writing a temporary one and moving it. The offline capture needs it and the network piece. `expo-file-system` 58 has no call for backup exclusion, so the template sets `android.allowBackup: false` (Android then keeps all app data out of backups) and brings `plugins/with-store-outside-backup.js`, which marks the folder on iOS at every start. Files keep the iOS default protection: unreadable after a restart until the phone is unlocked once. A stricter class would refuse to store a recording when the phone is locked right after speaking.
- **Recording** needs `expo-audio` and the microphone text in `app.json`. It records mono AAC at 64 kbit/s, enough for speech.

</details>

<a id="known-limits"></a>

<details>
<summary>Known limits to check before you plan</summary>

The open points that matter when you plan an app:

- Hand-built screens need your own native component or show the "Open on the web" page; many such pages are a risk in Apple's app review, and the browser asks for a second sign-in.
- Photo capture and sharing files are verified in unit tests only; audio level on a real device is not measured yet.
- Slide Over and Split View on the iPad are not measured.
- Android is checked against the system apps of an emulator only.

</details>
