// Maestro script (Rhino): opens an incident through the API as a second session.
var headers = { "content-type": "application/json", accept: "application/json" };
var login = http.post(SERVER + "/api/auth/login", {
  headers: headers,
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!login.ok) throw new Error("login failed: " + login.status);
var token = json(login.body).token;
// Unique per run, so a row left over from an earlier run cannot satisfy the check.
var title = "Live-Probe " + Date.now();
var write = http.post(SERVER + "/api/write", {
  headers: {
    "content-type": "application/json",
    accept: "application/json",
    authorization: "Bearer " + token,
  },
  body: JSON.stringify({
    type: "publicstatus:write:incident:open",
    payload: { title: title, body: "Opened by the device test." },
  }),
});
if (!write.ok) throw new Error("write failed: " + write.status);
output.incidentTitle = title;
