// Pure data (no imports): the web client plugin pivots it into the browser store and feature.ts
// spreads it into the server-side bundle. Other languages live in the locale packages.
type English = { readonly en: string };

export const MY_DEVICES_I18N: Readonly<Record<string, English>> = {
  "screen:my-devices.title": { en: "Signed-in devices" },
  "channel-push.devices.leadOne": {
    en: "Here you are signed in. On phones and tablets you also see whether notifications are on there.",
  },
  "channel-push.devices.leadTwo": {
    en: "Here you are signed in. Signing out a phone or tablet with notifications on applies to both administrations. On phones and tablets you also see whether notifications are on there.",
  },
  "channel-push.devices.leadMany": {
    en: "Here you are signed in. Signing out a phone or tablet with notifications on applies to all your administrations. On phones and tablets you also see whether notifications are on there.",
  },
  "channel-push.devices.thisDevice": { en: "This device" },
  "channel-push.devices.kindApp": { en: "App" },
  "channel-push.devices.unnamedPhone": { en: "Phone or tablet" },
  "channel-push.devices.unnamedBrowser": { en: "Browser" },
  "channel-push.devices.browserOnSystem": { en: "{browser} on {system}" },
  "channel-push.devices.signedInToday": { en: "signed in today, {time}" },
  "channel-push.devices.signedInSince": { en: "signed in since {date}" },
  "channel-push.devices.activeNow": { en: "active now" },
  "channel-push.devices.lastActive": { en: "last active {ago}" },
  "channel-push.devices.ago.today": { en: "today" },
  "channel-push.devices.ago.yesterday": { en: "yesterday" },
  "channel-push.devices.ago.days": { en: "{count} days ago" },
  "channel-push.devices.newToday": { en: "New today" },
  "channel-push.devices.notYou": {
    en: "Not you? Sign it out and change your password.",
  },
  "channel-push.devices.stateOn": { en: "On" },
  "channel-push.devices.stateBrowser": { en: "Only in the app itself" },
  "channel-push.devices.stateOff": { en: "Off on the device" },
  "channel-push.devices.stateUnknown": { en: "Not reported yet" },
  "channel-push.devices.hintOff": {
    en: "Switching on only works on the device, in its settings.",
  },
  "channel-push.devices.hintOffAndroid": {
    en: "Switching on only works on the device: Settings, Apps, this app, Notifications.",
  },
  "channel-push.devices.hintOffIos": {
    en: "Switching on only works on the device: Settings, Apps, this app, Notifications.",
  },
  "channel-push.devices.hintOffAndroidNamed": {
    en: "Switching on only works on the device: Settings, Apps, {app}, Notifications.",
  },
  "channel-push.devices.hintOffIosNamed": {
    en: "Switching on only works on the device: Settings, Apps, {app}, Notifications.",
  },
  "channel-push.devices.hintUnknown": {
    en: "This device has not told us yet. Open the app there once.",
  },
  "channel-push.devices.lastTest": { en: "Last test alarm {when}: {result}" },
  "channel-push.devices.testRang": { en: "it rang" },
  "channel-push.devices.testSilent": { en: "it arrived without sound" },
  "channel-push.devices.testNothing": { en: "nothing arrived" },
  "channel-push.devices.testOpen": { en: "not confirmed yet" },
  "channel-push.devices.testRejected": { en: "the provider did not accept it" },
  "channel-push.devices.testTooLate": { en: "it came too late and was not sent" },
  "channel-push.devices.signOut": { en: "Sign out" },
  "channel-push.devices.signOutTitle": { en: "Sign out {name}?" },
  "channel-push.devices.signOutBody": {
    en: "The device gets no more notifications right away. Whoever uses it has to sign in again.",
  },
  "channel-push.devices.signOutDone": { en: "{name} is signed out." },
  "channel-push.devices.signOutFailed": { en: "Signing out failed. Please try again." },
  "channel-push.devices.cancel": { en: "Cancel" },
  "channel-push.devices.signOutOthers": { en: "Sign out all other devices" },
  "channel-push.devices.signOutOthersNote": {
    en: "You stay signed in here. On all other devices you have to sign in again.",
  },
  "channel-push.devices.signOutOthersTitle": { en: "Sign out all other devices?" },
  "channel-push.devices.signOutOthersBody": {
    en: "None of them gets notifications any more. Whoever uses them has to sign in again.",
  },
  "channel-push.devices.signOutOthersDone.one": { en: "1 other device is signed out." },
  "channel-push.devices.signOutOthersDone.other": { en: "{count} other devices are signed out." },
  "channel-push.devices.signOutOthersNone": { en: "There is no other device." },
  "channel-push.devices.loadFailed": { en: "The devices could not be loaded." },
  "channel-push.devices.empty": { en: "No signed-in devices." },
  "channel-push.summary.title": { en: "Your phones and tablets" },
  "channel-push.summary.allOn": { en: "Notifications are on on all of them." },
  "channel-push.summary.someOff": { en: "{names}: notifications are off on the device." },
  "channel-push.summary.link": { en: "See signed-in devices" },
  "channel-push.devices.colDevice": { en: "Device" },
  "channel-push.devices.colNotifications": { en: "Notifications" },
  "channel-push.devices.kindAppNamed": { en: "{app} app" },
  "channel-push.devices.stateBrowserNamed": { en: "Only in {app} itself" },
  "channel-push.devices.hintUnknownNamed": {
    en: "This device has not told us yet. Open {app} there once.",
  },
  "channel-push.summary.someUnknown": { en: "{names}: not reported yet. Open the app there once." },
  "channel-push.summary.noPhone": { en: "You are not signed in on any phone or tablet." },
};
