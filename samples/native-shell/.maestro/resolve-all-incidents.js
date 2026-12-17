// Maestro script (Rhino): resolves every open incident, so the start page reads all clear.
// Local servers only: on a real tenant this would close incidents on the public status page.
if (!/^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:|\/|$)/.test(SERVER)) {
  throw new Error("resolve-all-incidents runs against a local server only, not " + SERVER);
}
var headers = { "content-type": "application/json", accept: "application/json" };
var login = http.post(SERVER + "/api/auth/login", {
  headers: headers,
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!login.ok) throw new Error("login failed: " + login.status);
var auth = {
  "content-type": "application/json",
  accept: "application/json",
  authorization: "Bearer " + json(login.body).token,
};
var list = http.post(SERVER + "/api/query", {
  headers: auth,
  body: JSON.stringify({ type: "publicstatus:query:incident:list", payload: { limit: 200 } }),
});
if (!list.ok) throw new Error("list failed: " + list.status);
json(list.body).data.rows.forEach((row) => {
  if (row.status === "resolved") return;
  var resolved = http.post(SERVER + "/api/write", {
    headers: auth,
    body: JSON.stringify({
      type: "publicstatus:write:incident:resolve",
      payload: { incidentId: row.id, body: "Resolved by the device test." },
    }),
  });
  if (!resolved.ok) throw new Error("resolve failed: " + resolved.status);
});
