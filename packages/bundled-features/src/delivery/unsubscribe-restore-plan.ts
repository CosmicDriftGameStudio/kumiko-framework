import { DELIVERY_MODES, FOLLOW_DEFAULT } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";

// Where one tenant stood before the link switched the topic off: enough to put it back, and
// signed into the undo token so the undo form can never carry its own values.
export const restoreRowSchema = z.object({
  notificationType: z.string().min(1),
  mode: z.enum(DELIVERY_MODES),
});

export const restorePlanSchema = z.object({
  // What the topic did, for the words on the undo button.
  mode: z.enum(DELIVERY_MODES),
  // What the undo writes; "default" when the person had no choice of their own for the topic.
  own: z.enum([...DELIVERY_MODES, FOLLOW_DEFAULT]),
  rows: z.array(restoreRowSchema).max(50),
});

export type RestorePlan = z.infer<typeof restorePlanSchema>;
