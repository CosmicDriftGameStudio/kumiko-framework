import type {
  DeliveryMode,
  NotificationPageNotes,
  PolicySetter,
} from "@cosmicdrift/kumiko-types/notification-settings";

export type TeamSettingsPerson = {
  readonly userId: string;
  readonly displayName: string;
  readonly ownMode: DeliveryMode;
  readonly effectiveMode: DeliveryMode;
};

export type TeamSettingsCategory = {
  readonly category: string;
  readonly kind: "notice" | "alarm";
  readonly labelKey: string;
  readonly hintKey: string;
  readonly whenUnreadPossible: boolean;
  readonly collectedPossible: boolean;
  /** The own settings page shows this category as an on/off switch, so the team page does the same. */
  readonly plainSwitch?: boolean;
  /** What the catalog alone does for someone who never chose; what applies while `policy` is null. */
  readonly defaultMode: DeliveryMode;
  readonly policy: {
    readonly mode: DeliveryMode;
    readonly locked: boolean;
    readonly setBy: PolicySetter;
  } | null;
  /** In a role view: the default for all is locked, so this role cannot go below it. */
  readonly lockedForAll: boolean;
  /** What applies to someone of the shown view who never chose: the default for all or the role default, whichever wins. */
  readonly effectiveMode: DeliveryMode;
  readonly deviating: {
    /** Everyone who chose something else themselves; `people` lists at most 100 of them. */
    readonly total: number;
    readonly people: readonly TeamSettingsPerson[];
  };
};

/** Answer of delivery:query:team-notification-settings (mail channel of notices and alarms). */
export type TeamNotificationSettingsResult = NotificationPageNotes & {
  readonly tenantId: string;
  readonly tenantName: string;
  /** People the shown view applies to: everyone, or those holding `role`. */
  readonly memberCount: number;
  /** The role the view is for; empty means the defaults for everyone. */
  readonly role: string;
  /** Roles that at least one person holds here or that have a stored default, with how many hold them. */
  readonly roles: readonly {
    readonly role: string;
    readonly count: number;
    readonly hasOwnDefault: boolean;
  }[];
  /** The same fixed send times for everyone in the team; `nextAt` is the next send as an ISO instant. */
  readonly collectedMail: {
    readonly hours: readonly number[];
    readonly nextAt: string;
    /** IANA zone of the administration; the times and "today" are read in it. */
    readonly timeZone: string;
  };
  readonly categories: readonly TeamSettingsCategory[];
};

export type PreferenceScope = "current" | "all-memberships";

/** Where an unsubscribe link takes effect, per own tenant. */
export type UnsubscribePlanEntry = {
  readonly tenantId: string;
  readonly state: "will-unsubscribe" | "already-off" | "locked";
};

/** Answer of delivery:query:unsubscribe-plan. `maskedAddress` is null when the person has no address. */
export type UnsubscribePlan = {
  readonly entries: readonly UnsubscribePlanEntry[];
  readonly maskedAddress: string | null;
  /** The workspace the mail came from; its entry tells the page whether this very workspace is locked. */
  readonly linkTenantId: string;
  /** The topic the link switches off, named in the language of the mail ("Handlungsbedarf"). */
  readonly topic: string;
  /** The category also reaches the in-app list, so a switched-off mail still shows there. */
  readonly hasInAppChannel: boolean;
  /** The category also reaches the phone as a push. */
  readonly hasPushChannel: boolean;
};
