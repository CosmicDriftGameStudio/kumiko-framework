import { defineFeature, i18nKey, templateVariable } from "@cosmicdrift/kumiko-framework/engine";
import { toKeyFirst } from "../translations";
import { noticeSendWrite } from "./handlers/notice-send.write";
import { noticesTranslations } from "./i18n";

const MINUTES_PER_WEEK = 7 * 24 * 60;

const MAIL_VARIABLES = {
  title: templateVariable.text({ required: true }),
  detail: templateVariable.text({ required: true }),
  url: templateVariable.link({ required: true }),
} as const;

const ACTION_REQUIRED_MAIL_VARIABLES = {
  ...MAIL_VARIABLES,
  firstName: templateVariable.text({ required: true }),
  buttonLabel: templateVariable.text({ required: true }),
} as const;

const actionRequiredBody = (greeting: string): string =>
  `<p>${greeting} <span data-variable="firstName"></span>,</p><p><span data-variable="detail"></span></p><p><a data-button href="{{url}}"><span data-variable="buttonLabel"></span></a></p>`;

const mailBody = (button: string): string =>
  `<h1><span data-variable="title"></span></h1><p><span data-variable="detail"></span></p><p><a data-button href="{{url}}">${button}</a></p>`;

const noticeTemplates = {
  inApp: (data: Record<string, unknown>) => ({
    title: String(data["title"]),
    ...(typeof data["detail"] === "string" && data["detail"] !== "" && { body: data["detail"] }),
  }),
};

export const noticesFeature = defineFeature("notices", (r) => {
  r.requires({ features: ["delivery", "channel-in-app"] });

  r.translations({ keys: toKeyFirst(noticesTranslations) });

  r.notification({
    name: "action-required",
    variables: ACTION_REQUIRED_MAIL_VARIABLES,
    template: {
      de: { body: actionRequiredBody("Guten Tag") },
      en: { body: actionRequiredBody("Hello") },
    },
    meta: {
      de: { subject: "{{title}}" },
      en: { subject: "{{title}}" },
    },
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "action-required",
      channels: { inApp: "on", email: "off", push: "on" },
      timeToLiveMinutes: MINUTES_PER_WEEK,
      substitute: true,
    },
    templates: {
      ...noticeTemplates,
      push: () => ({
        title: "Handlungsbedarf",
        body: "Es wartet etwas auf dich.",
      }),
    },
  });

  r.notification({
    name: "reminder",
    variables: MAIL_VARIABLES,
    template: {
      de: { body: mailBody("Ansehen") },
      en: { body: mailBody("Open") },
    },
    meta: {
      de: { subject: "{{title}}" },
      en: { subject: "{{title}}" },
    },
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "reminders",
      channels: { inApp: "on", email: "off", push: "on" },
      timeToLiveMinutes: MINUTES_PER_WEEK,
      substitute: true,
      proof: {},
    },
    templates: {
      ...noticeTemplates,
      push: () => ({
        title: "Erinnerung",
        body: "Ein Termin steht an.",
      }),
    },
  });

  r.notification({
    name: "daily-briefing",
    variables: MAIL_VARIABLES,
    template: {
      de: { body: mailBody("Heute ansehen") },
      en: { body: mailBody("See today") },
    },
    meta: {
      de: { subject: "Dein Briefing für heute" },
      en: { subject: "Your briefing for today" },
    },
    unsubscribe: true,
    catalog: {
      kind: "notice",
      category: "daily-briefing",
      channels: { email: "off" },
      timeToLiveMinutes: 24 * 60,
    },
  });

  r.notification({
    name: "tips-offers",
    variables: MAIL_VARIABLES,
    template: {
      de: { body: mailBody("Mehr erfahren") },
      en: { body: mailBody("Learn more") },
    },
    meta: {
      de: { subject: "{{title}}" },
      en: { subject: "{{title}}" },
    },
    unsubscribe: true,
    requiresOptIn: true,
    catalog: {
      kind: "marketing",
      category: "tips-offers",
      channels: { email: "off" },
      timeToLiveMinutes: MINUTES_PER_WEEK,
    },
  });

  r.writeHandler(noticeSendWrite);

  r.nav({ id: "group", label: i18nKey("notices.nav.group"), order: 95 });
  r.nav({
    id: "settings",
    label: i18nKey("notices.nav.settings"),
    parent: "notices:nav:group",
    screen: "delivery:screen:notification-settings",
    order: 10,
  });
  r.nav({
    id: "team",
    label: i18nKey("notices.nav.team"),
    parent: "notices:nav:group",
    screen: "delivery:screen:team-notification-settings",
    order: 20,
  });
  r.nav({
    id: "sender",
    label: i18nKey("notices.nav.sender"),
    parent: "notices:nav:group",
    screen: "delivery:screen:sender-settings",
    order: 22,
  });
  r.nav({
    id: "absences",
    label: i18nKey("notices.nav.absences"),
    parent: "notices:nav:group",
    screen: "delivery:screen:delivery-absences",
    order: 25,
  });
  r.nav({
    id: "devices",
    label: i18nKey("notices.nav.devices"),
    parent: "notices:nav:group",
    screen: "channel-push:screen:my-devices",
    order: 30,
  });
});
