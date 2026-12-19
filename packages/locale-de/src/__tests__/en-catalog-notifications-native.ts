// English copy of the native notification masks.

export const notificationsNativeEnCatalog: Readonly<Record<string, string>> = {
  "kumiko.native.notifications.loading": "Loading …",
  "kumiko.native.notifications.retry": "Try again",
  "kumiko.native.notifications.back": "Back",
  "kumiko.native.notifications.repeat": "Repeat test alarm",
  "kumiko.native.notifications.openSettings": "Open settings",
  "kumiko.native.notifications.thisApp": "this app",
  "kumiko.native.notifications.todayAt": "today, {time}",
  "kumiko.native.notifications.list.and": "{head} and {last}",
  "kumiko.native.notifications.whatAlarms": "alarms",
  "kumiko.native.notifications.whatNotices": "notifications",
  "kumiko.native.notifications.accountHint.notice.one": "1 device without notifications",
  "kumiko.native.notifications.accountHint.notice.many": "{count} devices without notifications",
  "kumiko.native.notifications.pushGroup": "On your devices",
  "kumiko.native.notifications.devicesRow": "Signed-in devices",
  "kumiko.native.notifications.devicesHint": "{off} of {total} without {what}",
  "kumiko.native.notifications.testRow.alarm.title": "Test alarm in 10 seconds",
  "kumiko.native.notifications.testRow.alarm.hint": "Rings like a real alarm, on all your devices",
  "kumiko.native.notifications.testRow.notice.title": "Send test notification",
  "kumiko.native.notifications.mailGroup": "By email",
  "kumiko.native.notifications.rings": "With sound.",
  "kumiko.native.notifications.quiet": "Quiet.",
  "kumiko.native.notifications.choice.differsHead": "Applies right now",
  "kumiko.native.notifications.choice.nowSetBy": "{mode}, set by {person}",
  "kumiko.native.notifications.choice.nowFixed": "{mode}, fixed for everyone",
  "kumiko.native.notifications.choice.appliesToAll": "By email, for all administrations",
  "kumiko.native.notifications.choice.fixedStays":
    "Fixed defaults stay in force. Less is not possible there.",
  "kumiko.native.notifications.mailAlways":
    "Emails about your access and contract always come through.",
  "kumiko.native.notifications.scopeTwo":
    "Applies to both administrations; you set them one by one on the computer.",
  "kumiko.native.notifications.scopeMany":
    "Applies to all {count} administrations; you set them one by one on the computer.",
  "kumiko.native.notifications.testTitle.alarm": "Test alarm",
  "kumiko.native.notifications.testTitle.notice": "Test notification",
  "kumiko.native.notifications.failedTitle": "The test could not start",
  "kumiko.native.notifications.tooMany":
    "You started the test too often. Try again in a few minutes.",
  "kumiko.native.notifications.unavailable": "The test is not available right now.",
  "kumiko.native.notifications.answerFailed": "Your answer was not saved",
  "kumiko.native.notifications.plan.sentTitle": "The test was sent",
  "kumiko.native.notifications.plan.sentLead":
    "The question appears on the device that should have received it.",
  "kumiko.native.notifications.plan.noneTitle": "Nothing could be sent",
  "kumiko.native.notifications.plan.noneLead":
    "None of your devices can receive notifications. Below you see how to switch them on.",
  "kumiko.native.notifications.plan.goesTo": "Goes to",
  "kumiko.native.notifications.plan.notGoesTo": "Does not go to",
  "kumiko.native.notifications.plan.howToSwitchOn": "Here is how to switch them on",
  "kumiko.native.notifications.reason.permission_off": "Notifications are off on this device.",
  "kumiko.native.notifications.reason.no_token":
    "This device is not registered for notifications yet.",
  "kumiko.native.notifications.question.home.alarm.title": "Did it ring?",
  "kumiko.native.notifications.question.home.alarm.lead": "Test alarm · {when}",
  "kumiko.native.notifications.question.home.notice.title": "Did it arrive?",
  "kumiko.native.notifications.question.home.notice.lead": "Test notification · {when}",
  "kumiko.native.notifications.question.home.answer.rang": "Yes",
  "kumiko.native.notifications.question.home.answer.silent": "No sound",
  "kumiko.native.notifications.question.home.answer.nothing": "Not received",
  "kumiko.native.notifications.outcome.silent.title": "Only the sound is missing",
  "kumiko.native.notifications.outcome.silent.lead": "Usually the device is set to silent.",
  "kumiko.native.notifications.outcome.silent.action": "Switch sound on",
  "kumiko.native.notifications.outcome.nothing.title": "Let’s find out why",
  "kumiko.native.notifications.outcome.nothing.lead": "Usually it is one of three settings.",
  "kumiko.native.notifications.outcome.nothing.action": "Check now",
  "kumiko.native.notifications.outcome.later": "Later",
  "kumiko.native.notifications.rang.title": "Great, it works",
  "kumiko.native.notifications.rang.lead": "Notifications reach this device.",
  "kumiko.native.notifications.silent.ios.step1.title": "Silent switch off",
  "kumiko.native.notifications.silent.ios.step1.text":
    "On the left of the iPhone, or the bell in Control Center. And turn the volume up.",
  "kumiko.native.notifications.silent.ios.step2.title": "Sleep Focus",
  "kumiko.native.notifications.silent.ios.step2.text":
    "Settings, Focus, Sleep, Apps: add {app} and allow urgent notifications.",
  "kumiko.native.notifications.silent.ios.note":
    "The button opens the settings of {app}. You find the Sleep Focus one level up under “Focus”.",
  "kumiko.native.notifications.silent.android.step1.title": "Silent mode off",
  "kumiko.native.notifications.silent.android.step1.text":
    "Turn up ringer and notification volume and switch silent mode off.",
  "kumiko.native.notifications.silent.android.step2.title": "Do not disturb",
  "kumiko.native.notifications.silent.android.step2.text":
    "Settings, Sounds and vibration, Do not disturb: allow exceptions for {app}.",
  "kumiko.native.notifications.silent.android.note":
    "The button opens the settings of {app}. You find “Do not disturb” one level up under “Sounds and vibration”.",
  "kumiko.native.notifications.nothing.title": "Nothing arrived",
  "kumiko.native.notifications.nothing.ios.step1.title": "Internet",
  "kumiko.native.notifications.nothing.ios.step1.text":
    "Does the iPhone have Wi-Fi or mobile data? Nothing arrives in airplane mode.",
  "kumiko.native.notifications.nothing.ios.step2.title": "Notifications allowed",
  "kumiko.native.notifications.nothing.ios.step2.text":
    "Settings, Apps, {app}, Notifications: “Allow Notifications” and “Lock Screen” on.",
  "kumiko.native.notifications.nothing.ios.step3.title": "Sleep focus",
  "kumiko.native.notifications.nothing.ios.step3.text":
    "Settings, Focus, Sleep, Apps: add {app} and allow urgent notifications.",
  "kumiko.native.notifications.nothing.android.step1.title": "Internet",
  "kumiko.native.notifications.nothing.android.step1.text":
    "Does the phone have Wi-Fi or mobile data? Nothing arrives in airplane mode.",
  "kumiko.native.notifications.nothing.android.step2.title": "Notifications allowed",
  "kumiko.native.notifications.nothing.android.step2.text":
    "Settings, Apps, {app}, Notifications: allow notifications and turn “Lock screen” on.",
  "kumiko.native.notifications.nothing.android.step3.title": "Do not disturb",
  "kumiko.native.notifications.nothing.android.step3.text":
    "Settings, Sounds and vibration, Do not disturb: allow exceptions for {app}.",
  "kumiko.native.notifications.provider.ios": "Apple",
  "kumiko.native.notifications.provider.android": "Google",
  "kumiko.native.notifications.declined.rejected.title": "The test was not accepted",
  "kumiko.native.notifications.declined.rejected.lead":
    "{provider} refused the message. Try again; if that does not help, sign in again on this device.",
  "kumiko.native.notifications.declined.too_late.title": "The test was not sent",
  "kumiko.native.notifications.declined.too_late.lead":
    "It came too late to count, so nothing was sent. Try again.",
  "kumiko.native.notifications.devicesPhones": "Phones and tablets",
  "kumiko.native.notifications.devicesBrowsers": "Browsers",
  "kumiko.native.notifications.pushGroupAlarm": "Alarms on your devices",
  "kumiko.native.notifications.accountHint.alarm.one": "1 device without alarms",
  "kumiko.native.notifications.accountHint.alarm.many": "{count} devices without alarms",
  "kumiko.native.notifications.device.alarm.on": "Alarms allowed",
  "kumiko.native.notifications.device.alarm.off": "Alarms switched off on the device",
  "kumiko.native.notifications.device.alarm.unconfirmed": "Alarms allowed, test not confirmed",
  "kumiko.native.notifications.device.alarm.browser": "There are no alarms in the browser",
  "kumiko.native.notifications.device.notice.on": "Notifications allowed",
  "kumiko.native.notifications.device.notice.off": "Notifications switched off on the device",
  "kumiko.native.notifications.device.notice.unconfirmed":
    "Notifications allowed, test not confirmed",
  "kumiko.native.notifications.device.notice.browser": "There are no notifications in the browser",
  "kumiko.native.notifications.device.alarm.unconfirmedHint":
    "Open the app there and say whether it rang.",
  "kumiko.native.notifications.device.notice.unconfirmedHint":
    "Open the app there and say whether it arrived.",
  "kumiko.native.notifications.help.lead":
    "If that does not help, write to us. We can see whether {provider} accepted the test alarm.",
  "kumiko.native.notifications.help.row": "Request help",
  "kumiko.native.notifications.help.rowHint": "We reply by email.",
  "kumiko.native.notifications.testRow.last.rang": "Last test {when}: {device} rang",
  "kumiko.native.notifications.device.alarm.lastTest": "Last test alarm {when}: {result}",
  "kumiko.native.notifications.device.notice.lastTest": "Last test notification {when}: {result}",
  "kumiko.native.notifications.testRow.last.silent":
    "Last test {when}: {device} got it without sound",
  "kumiko.native.notifications.testRow.last.nothing":
    "Last test {when}: nothing arrived on {device}",
  "kumiko.native.notifications.testRow.last.open":
    "Last test {when}: the question on {device} is not answered yet",
  "kumiko.native.notifications.testRow.last.rejected":
    "Last test {when}: the test to {device} was not accepted",
  "kumiko.native.notifications.testRow.last.too_late":
    "Last test {when}: not sent to {device}, it came too late",
  "kumiko.native.notifications.alarmNote.ios":
    "So an alarm wakes you at night: do not put the device on silent, and allow urgent notifications in the Sleep Focus.",
  "kumiko.native.notifications.alarmNote.android":
    "So an alarm wakes you at night: do not put the device on silent, and allow exceptions in “Do not disturb”.",
  "kumiko.native.notifications.intro":
    "In {app} you always see everything. Here you choose, just for yourself, what else reaches you.",
  "kumiko.native.notifications.plan.alarm.title": "In {seconds} seconds it rings.",
  "kumiko.native.notifications.plan.alarm.lead":
    "Lock your phone now and put it down the way you do at night.",
  "kumiko.native.notifications.plan.notice.title":
    "In {seconds} seconds the test notification arrives.",
  "kumiko.native.notifications.plan.notice.lead": "Lock your phone now and wait a moment.",
  "kumiko.native.notifications.question.alarm.title": "Did your {device} ring?",
  "kumiko.native.notifications.question.notice.title": "Did the notification arrive?",
  "kumiko.native.notifications.deviceWord.ios": "iPhone",
  "kumiko.native.notifications.deviceWord.android": "phone",
  "kumiko.native.notifications.question.others.alarm.one":
    "The test alarm also went to your {devices}. It asks you the same when you open the app there.",
  "kumiko.native.notifications.question.others.alarm.many":
    "The test alarm also went to your devices {devices}. They ask you the same when you open the app there.",
  "kumiko.native.notifications.question.others.notice.one":
    "The test notification also went to your {devices}. It asks you the same when you open the app there.",
  "kumiko.native.notifications.question.others.notice.many":
    "The test notification also went to your devices {devices}. They ask you the same when you open the app there.",
  "kumiko.native.notifications.answer.alarm.rang": "Yes",
  "kumiko.native.notifications.answer.alarm.silent": "It arrived, but without sound",
  "kumiko.native.notifications.answer.alarm.nothing": "Nothing arrived",
  "kumiko.native.notifications.answer.notice.rang": "Yes",
  "kumiko.native.notifications.answer.notice.silent": "Yes, but without sound",
  "kumiko.native.notifications.answer.notice.nothing": "No, nothing arrived",
  "kumiko.native.notifications.silent.alarm.title": "How to make it ring at night too",
  "kumiko.native.notifications.silent.notice.title": "It arrived, but without sound",
  "kumiko.native.notifications.device.howOn.neutral":
    "Switch on there: in the device settings under the notifications of {app}",
  "kumiko.native.notifications.device.howOn.ios":
    "Switch on there: Settings, Apps, {app}, Notifications",
  "kumiko.native.notifications.device.howOn.android":
    "Switch on there: Settings, Apps, {app}, Notifications",
  "kumiko.native.notifications.signOut.body.alarm":
    "The device gets no more alarms right away. Whoever uses it has to sign in again.",
  "kumiko.native.notifications.signOut.body.notice":
    "The device gets no more notifications right away. Whoever uses it has to sign in again.",
  "kumiko.native.notifications.denied.alarm.title": "This {device} gets no alarms.",
  "kumiko.native.notifications.denied.alarm.lead": "An alarm would not wake you.",
  "kumiko.native.notifications.denied.notice.title": "This {device} gets no notifications.",
  "kumiko.native.notifications.denied.notice.lead": "You learn nothing while the app is not open.",
  "kumiko.native.notifications.denied.hint.ios":
    "In the settings, tap “Notifications” and switch them on.",
  "kumiko.native.notifications.denied.hint.android":
    "In the settings, tap “Notifications” and switch them on.",
  "kumiko.native.notifications.allowed.alarm.title": "Alarms are allowed again.",
  "kumiko.native.notifications.allowed.alarm.lead": "Whether one wakes you, the test alarm shows.",
  "kumiko.native.notifications.allowed.alarm.test": "Test alarm in 10 seconds",
  "kumiko.native.notifications.allowed.notice.title": "Notifications are allowed again.",
  "kumiko.native.notifications.allowed.notice.lead": "Run a test to see whether they arrive.",
  "kumiko.native.notifications.allowed.notice.test": "Send a test notification",
};
