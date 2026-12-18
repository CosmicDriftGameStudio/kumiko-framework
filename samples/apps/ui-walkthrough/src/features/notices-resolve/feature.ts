import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { noticeResolveWrite } from "./handlers/notice-resolve.write";

// Own feature because systemScope locks ctx.db, and notices needs it for nothing but this handler.
export const noticesResolveFeature = defineFeature("notices-resolve", (r) => {
  r.requires({ features: ["delivery"] });
  r.systemScope();
  r.writeHandler(noticeResolveWrite);
});
