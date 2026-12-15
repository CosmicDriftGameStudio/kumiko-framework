import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";
import { openAccess } from "../access";

// `title;estimateHours` per line. A line the handler cannot use is not written; it comes back
// in a `downloads` entry, so the user can fix those lines and import them again.
export const importTasksHandler = defineWriteHandler({
  name: "task:import",
  schema: z.object({ csv: z.string().min(1).max(200_000) }),
  access: openAccess.access,
  handler: async (event, ctx) => {
    const refused: string[] = [];
    let imported = 0;
    for (const line of event.payload.csv.split(/\r?\n/).filter((l) => l.trim() !== "")) {
      const [title = "", hours = ""] = line.split(";");
      const estimateHours = hours.trim() === "" ? 0 : Number(hours);
      if (title.trim() === "" || !Number.isFinite(estimateHours)) {
        refused.push(line);
        continue;
      }
      const created = await ctx.dispatch.write("task-board:write:task:create", {
        title: title.trim(),
        estimateHours,
      });
      if (created.isSuccess) imported += 1;
      else refused.push(line);
    }
    return {
      isSuccess: true as const,
      data: {
        imported,
        rejected: refused.length,
        downloads:
          refused.length === 0
            ? []
            : [
                {
                  label: "Rows that were refused",
                  fileName: "refused-rows.csv",
                  mimeType: "text/csv",
                  content: refused.join("\n"),
                },
              ],
      },
    };
  },
});
