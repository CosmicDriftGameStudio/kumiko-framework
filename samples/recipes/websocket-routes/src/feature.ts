import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

// #region echo
export const echoFeature = defineFeature("echo", (r) => {
  r.webSocketRoute({
    path: "/api/ws/echo",
    maxMessageBytes: 16 * 1024,
    maxConnectionsPerUser: 2,
    connect: (_c, { user }) => ({
      onOpen: (connection) => connection.send(`hello ${user.id}`),
      onMessage: (data, connection) => connection.send(data),
      onClose: () => {
        // release whatever onOpen allocated
      },
    }),
  });
});
// #endregion echo
