import type { AdminNavArea } from "@cosmicdrift/kumiko-framework/engine";
import type { NotificationLinkFor } from "./notification-link.ts";
import type { NotificationSubjectFor } from "./notification-subject.ts";

export type DeliveryFeatureOptions = {
  // Admin area of the delivery-log nav; unset leaves it to the app's workspace lists.
  readonly adminArea?: AdminNavArea;
  // Access gate for the delivery-log screen and the `log` query it reads —
  // both move together so the nav entry a role sees always matches a
  // callable handler. Default access.admin includes TenantAdmin,
  // who in a line-of-business app is the operator, not the platform — pass
  // access.systemAdmin to keep this platform-only and out of their nav.
  readonly access?: readonly string[];
  // Attempt events and log rows older than this many days are pruned by a daily job. Default 90;
  // `false` keeps the log forever. Messages of kind "security" stay 1095 days (3 years) or this
  // period if it is longer.
  readonly attemptLogRetentionDays?: number | false;
  // Local hours (0 to 23, tenant time zone) at which the collected mail goes out. Default 9 and 15.
  readonly collectedMailHours?: readonly number[];
  // ISO date from which the app delivers to phones. Before it the notification pages show no phone
  // switch and say from when; delivery itself is not changed.
  readonly pushStartsOn?: string;
  // Translation key of one sentence on the notification pages about who gets alarms.
  readonly audienceNoteKey?: string;
  // Base delay between the retries of a failed send, doubled each time. Default 3 seconds.
  readonly sendRetryDelayMs?: number;
  // Page of the app for the in-app target of a notification: the link of its line in the collected
  // mail, the "Open in the app" button of a single mail to a person with an account, and the link
  // of the proof page. A `data.url` of the notification wins; only an absolute https address counts.
  // The framework adds the administration, and the web session asks before it switches there.
  readonly notificationLinkFor?: NotificationLinkFor;
  // Short name of the record a notification is about ("Loan Nordstrasse 4"), shown under
  // "Deliveries" and on the proof page. Called at most once per target and page, with a database
  // limited to that row's administration; a failure or no answer leaves the line out.
  readonly notificationSubjectFor?: NotificationSubjectFor;
  // Additions of the app to the pages behind a mailed unsubscribe link. Both paths are
  // relative to the host that serves the page.
  readonly unsubscribePage?: UnsubscribePageOptions;
};

export type UnsubscribePageOptions = {
  // Page of the app a dead link is sent to, where the visitor can ask for a new one.
  // Unset keeps the built-in "link no longer valid" page.
  readonly invalidLinkPath?: string;
  // Extra link on the confirmation page of a recipient without account, e.g. to narrow
  // the subscription instead of ending it. `labelKey` is a mail translation key.
  readonly changeLink?: { readonly path: string; readonly labelKey: string };
  // Set when the app deletes a recipient without account on unsubscribe: the result page's
  // button reads "Subscribe again", lifts the block and then forwards to this path.
  readonly resubscribePath?: string;
};

export const SEND_RETRY_DELAY_MS = 3_000;
// Doubling from 3 s: the first retries come within seconds, the last one after about six minutes.
export const SEND_RETRIES = 7;
