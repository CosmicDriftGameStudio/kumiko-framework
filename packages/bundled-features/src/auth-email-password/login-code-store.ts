import { createEmailLoginCodeStore } from "../shared/index.ts";

export const loginCodeStore = createEmailLoginCodeStore({ purpose: "login-code" });
