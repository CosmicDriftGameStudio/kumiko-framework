// Maestro script (Rhino): a second session schedules a maintenance (STEP=schedule) and later starts it (STEP=start).
function post(path, body, token) {
  var headers = { "content-type": "application/json", accept: "application/json" };
  if (token) headers.authorization = "Bearer " + token;
  var response = http.post(SERVER + path, { headers: headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(path + " failed: " + response.status);
  return json(response.body);
}
function scheduleMaintenance() {
  output.token = post("/api/auth/login", { email: EMAIL, password: PASSWORD }).token;
  // Unique per run, so a row left over from an earlier run cannot satisfy the check.
  output.maintenanceTitle = "Toast-Probe " + Date.now();
  var start = Date.now() + 3600000;
  var scheduled = post(
    "/api/write",
    {
      type: "publicstatus:write:maintenance:schedule",
      payload: {
        title: output.maintenanceTitle,
        body: "Scheduled by the device test.",
        scheduledStart: new Date(start).toISOString(),
        scheduledEnd: new Date(start + 3600000).toISOString(),
      },
    },
    output.token,
  );
  output.maintenanceId = scheduled.data.id;
}
function startMaintenance() {
  post(
    "/api/write",
    { type: "publicstatus:write:maintenance:start", payload: { id: output.maintenanceId } },
    output.token,
  );
}
if (STEP === "schedule") scheduleMaintenance();
else startMaintenance();
