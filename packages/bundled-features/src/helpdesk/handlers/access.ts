export const REPORT_ACCESS = {
  openToAll: {
    reason:
      "every signed-in user may report a problem; name, email and tenant come from the session and the request is bound to the caller's own userId",
    personalData: "tenant-members",
  },
} as const;

export const WRITE_BACK_ACCESS = {
  openToAll: {
    reason:
      "every signed-in user may write back on a request they filed; the handler answers not-found unless the request's reporterUserId is the caller's own",
    personalData: "tenant-members",
  },
} as const;

// Query handlers may not carry personalData: the handler filters to the caller's userId itself.
export const MY_REQUESTS_ACCESS = {
  openToAll: {
    reason:
      "every signed-in user reads the requests they reported themselves; the handler filters to the caller's userId from the session",
  },
} as const;
