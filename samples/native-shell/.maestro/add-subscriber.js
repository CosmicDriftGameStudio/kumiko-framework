// Maestro script (Rhino): signs up an e-mail subscriber through the API, as a visitor of the status page would.
var headers = { "content-type": "application/json", accept: "application/json" };
var login = http.post(SERVER + "/api/auth/login", {
  headers: headers,
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!login.ok) throw new Error("login failed: " + login.status);
// Unique per run, so a row left over from an earlier run cannot satisfy the check.
var address = "anna" + Date.now() + "@example.test";
var write = http.post(SERVER + "/api/write", {
  headers: {
    "content-type": "application/json",
    accept: "application/json",
    authorization: "Bearer " + json(login.body).token,
  },
  body: JSON.stringify({
    type: "publicstatus:write:email-subscriber:subscribe",
    payload: { email: address },
  }),
});
if (!write.ok) throw new Error("subscribe failed: " + write.status);
output.subscriberAddress = address;
