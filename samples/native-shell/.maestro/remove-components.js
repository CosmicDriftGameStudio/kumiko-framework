// Maestro script (Rhino): deletes components named NAME left over from earlier runs, so neither the
// plan's component limit nor a duplicate name decides the run.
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
  body: JSON.stringify({ type: "publicstatus:query:component:list", payload: {} }),
});
if (!list.ok) throw new Error("list failed: " + list.status);
json(list.body).data.rows.forEach((row) => {
  if (row.name !== NAME) return;
  var removed = http.post(SERVER + "/api/write", {
    headers: auth,
    body: JSON.stringify({ type: "publicstatus:write:component:delete", payload: { id: row.id } }),
  });
  if (!removed.ok) throw new Error("delete failed: " + removed.status);
});
