// Maestro script (Rhino): resolves every open incident, so the start page reads all clear.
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
  body: JSON.stringify({ type: "publicstatus:query:incident:list", payload: {} }),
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
