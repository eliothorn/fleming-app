// Smoke test for the role-scoping boundary and the production-safety invariants.
//
// Role scoping in app/api/buildium/bootstrap/route.js is the security boundary:
// it decides, server-side, what each role's browser is allowed to receive. It had
// no automated cover, so a future refactor could widen it silently.
//
//   node scripts/smoke.js                                  # local, full run
//   node scripts/smoke.js https://your-app.vercel.app      # public-safety subset
//
// Against a deployed URL the role tests are skipped automatically: the
// @fleming.test accounts are locked out there by design (ALLOW_DEMO_ACCOUNTS),
// and that lockout is itself one of the things asserted.
//
// Exit code 0 = all passed, 1 = something failed.

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)/.test(BASE);
const PASSWORD = "demo1234";
const TIMEOUT_MS = 90_000; // a cold bootstrap pages ~30 throttled Buildium requests

const ACCOUNTS = {
  employee: "marcus@fleming.test",
  resident: "sarah@fleming.test",
  owner: "robert@fleming.test",
  vendor: "daflure@fleming.test",
  applicant: "jordan@fleming.test",
};

let passed = 0;
const failures = [];

function check(name, ok, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failures.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}

async function req(path, { method = "GET", body, cookie, headers = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, setCookie: res.headers.get("set-cookie") || "" };
  } finally {
    clearTimeout(timer);
  }
}

async function login(email) {
  const res = await req("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  if (res.status !== 200) return null;
  const m = /fl_session=([^;]+)/.exec(res.setCookie);
  return m ? `fl_session=${m[1]}` : null;
}

const isEmpty = (v) => Array.isArray(v) && v.length === 0;

// ── The invariants that must hold no matter where this runs ───────────────────
async function publicSafety() {
  console.log(`\nProduction safety (${BASE})`);

  for (const role of ["employee", "owner"]) {
    const res = await req("/api/auth/login", {
      method: "POST",
      body: { email: ACCOUNTS[role], password: PASSWORD },
    });
    if (IS_LOCAL) {
      check(`demo ${role} CAN sign in locally (ALLOW_DEMO_ACCOUNTS)`, res.status === 200, `got ${res.status}`);
    } else {
      check(`demo ${role} is LOCKED OUT`, res.status === 401,
        res.status === 200 ? "PUBLISHED PASSWORD GRANTS REAL ACCESS" : `got ${res.status}`);
    }
  }

  const seed = await req("/api/auth/seed-demo", { method: "POST" });
  check("seed-demo endpoint is closed", seed.status === 403, `got ${seed.status}`);

  const anon = await req("/api/buildium/bootstrap");
  check("bootstrap rejects anonymous callers", anon.status === 401, `got ${anon.status}`);

  const anonInsp = await req("/api/inspections");
  check("inspections rejects anonymous callers", anonInsp.status === 401, `got ${anonInsp.status}`);

  // Occupancy maps tenant names onto unit numbers, so it must never be readable
  // without an employee session.
  const anonOcc = await req("/api/buildium/occupancy?propertyId=1");
  check("occupancy rejects anonymous callers", anonOcc.status === 401, `got ${anonOcc.status}`);

  for (const [label, path, method] of [
    ["map", "/api/buildium/map", "GET"],
    ["vacancies", "/api/buildium/vacancies", "GET"],
    ["owner reports", "/api/reports/owner", "GET"],
    ["lease renewals", "/api/buildium/renewals", "GET"],
    ["office dashboard lists", "/api/office", "GET"],
    ["office dashboard mail", "/api/office/mail", "GET"],
    ["office dashboard mail actions", "/api/office/mail", "POST"],
    ["office dashboard alerts", "/api/office/alerts", "GET"],
    ["office dashboard check-in", "/api/office/checkin", "GET"],
    ["office dashboard check-in changes", "/api/office/checkin", "POST"],
    ["office dashboard refresh", "/api/office/refresh", "POST"],
    ["office dashboard marks", "/api/office/marks", "POST"],
    ["the Gmail script without a key", "/api/office/gmail", "POST"],
    ["the scheduled Buildium check", "/api/cron/office-refresh", "GET"],
    ["office dashboard email", "/api/office/email", "POST"],
    ["office dashboard log", "/api/office/log", "POST"],
    ["assignment notices", "/api/notify/assignment", "POST"],
    // The two writes. Anonymous must never reach the broker's account.
    ["work-order creation", "/api/buildium/orders", "POST"],
  ]) {
    const r = await req(path, method === "POST" ? { method: "POST", body: {} } : {});
    check(`${label} reject anonymous callers`, r.status === 401, `got ${r.status}`);
  }
  const anonPatch = await req("/api/buildium/orders/WO-1", { method: "PATCH", body: { status: "done" } });
  check("work-order updates reject anonymous callers", anonPatch.status === 401, `got ${anonPatch.status}`);
}

// ── Role scoping: what each role's browser is allowed to receive ──────────────
async function roleScoping() {
  console.log(`\nRole scoping (${BASE})`);
  const cookies = {};
  for (const [role, email] of Object.entries(ACCOUNTS)) {
    cookies[role] = await login(email);
    if (!cookies[role]) {
      check(`sign in as ${role}`, false, "could not authenticate — is ALLOW_DEMO_ACCOUNTS set?");
      return;
    }
  }

  const boot = {};
  for (const role of Object.keys(ACCOUNTS)) {
    const res = await req("/api/buildium/bootstrap", { cookie: cookies[role] });
    if (res.status !== 200 || !res.json) {
      check(`bootstrap loads for ${role}`, false, `got ${res.status}`);
      return;
    }
    boot[role] = res.json;
    check(`bootstrap loads for ${role}`, res.json.me?.role === role, `role came back as ${res.json.me?.role}`);
  }

  // Templates are employee-only.
  for (const role of ["resident", "owner", "vendor", "applicant"]) {
    check(`${role} receives no templates`, isEmpty(boot[role].templates));
  }

  // Portfolio data is staff/owner only.
  for (const role of ["resident", "vendor", "applicant"]) {
    check(`${role} receives no properties`, isEmpty(boot[role].properties));
    check(`${role} receives no balances`, isEmpty(boot[role].balances));
    check(`${role} receives no inspections`, isEmpty(boot[role].inspections));
  }

  // A resident must only ever receive their own work orders.
  const meR = boot.resident.me?.entity || {};
  const strayResident = (boot.resident.orders || []).filter((o) =>
    meR.tenantId != null && o.residentId != null ? o.residentId !== meR.tenantId : o.residentName !== meR.name
  );
  check("resident receives only their own orders", strayResident.length === 0,
    `${strayResident.length} order(s) belonging to someone else`);

  // A vendor must only ever receive work assigned to them.
  const meV = boot.vendor.me?.entity || {};
  const strayVendor = (boot.vendor.orders || []).filter((o) => o.vendorId !== meV.vendorId);
  check("vendor receives only their own orders", strayVendor.length === 0,
    `${strayVendor.length} order(s) assigned elsewhere`);

  check("applicant receives no orders", isEmpty(boot.applicant.orders));

  // Occupancy backs the staff work-order picker and exposes who lives where, so
  // only employees may read it. Employees are checked for reachability only —
  // asserting a unit count would tie the test to the broker's live portfolio.
  for (const role of ["resident", "owner", "vendor", "applicant"]) {
    const r = await req("/api/buildium/occupancy?propertyId=1", { cookie: cookies[role] });
    check(`${role} GET /api/buildium/occupancy → 403`, r.status === 403, `got ${r.status}`);
  }
  const empOcc = await req("/api/buildium/occupancy", { cookie: cookies.employee });
  check("employee occupancy without a property → 400", empOcc.status === 400, `got ${empOcc.status}`);

  // The map plots where the work is, which means property addresses and job
  // counts — office information, not something a resident or contractor gets.
  for (const role of ["resident", "vendor", "applicant"]) {
    const r = await req("/api/buildium/map", { cookie: cookies[role] });
    check(`${role} GET /api/buildium/map → 403`, r.status === 403, `got ${r.status}`);
  }

  // Owner reports name owners and their email addresses; employees only, and
  // notably NOT owners themselves.
  for (const role of ["resident", "owner", "vendor", "applicant"]) {
    const r = await req("/api/reports/owner", { cookie: cookies[role] });
    check(`${role} GET /api/reports/owner → 403`, r.status === 403, `got ${r.status}`);
  }

  // Renewals carry every tenant's name, contact details and rent.
  for (const role of ["resident", "owner", "vendor", "applicant"]) {
    const r = await req("/api/buildium/renewals", { cookie: cookies[role] });
    check(`${role} GET /api/buildium/renewals → 403`, r.status === 403, `got ${r.status}`);
  }
  const empRenewals = await req("/api/buildium/renewals?summary=1", { cookie: cookies.employee });
  check("employee renewal counts load", empRenewals.status === 200 && Number.isInteger(empRenewals.json?.counts?.needs), `got ${empRenewals.status}`);

  // The office dashboard: everyone's contact details, and it can send email.
  for (const role of ["resident", "owner", "vendor", "applicant"]) {
    for (const [method, path] of [["GET", "/api/office"], ["GET", "/api/office/mail"], ["POST", "/api/office/mail"], ["GET", "/api/office/alerts"], ["GET", "/api/office/checkin"], ["POST", "/api/office/checkin"],
      ["POST", "/api/office/refresh"], ["POST", "/api/office/marks"], ["POST", "/api/office/email"], ["POST", "/api/office/log"]]) {
      const r = await req(path, { method, cookie: cookies[role], ...(method === "POST" ? { body: {} } : {}) });
      check(`${role} ${method} ${path} → 403`, r.status === 403, `got ${r.status}`);
    }
    const page = await req("/office", { cookie: cookies[role] });
    check(`${role} opening /office goes to the app`, page.status === 307 && !/Lease renewals/.test(page.text), `got ${page.status}`);
  }
  const office = await req("/api/office/refresh", { method: "POST", body: { part: "main" }, cookie: cookies.employee });
  check("employee office lists load", office.status === 200 && Array.isArray(office.json?.data?.repairs), `got ${office.status}`);
  const opened = await req("/api/office", { cookie: cookies.employee });
  check("the dashboard opens with the saved lists", opened.status === 200 && Array.isArray(opened.json?.main?.data?.repairs) && opened.json.main.due === false, `got ${opened.status}`);
  const badKey = await req("/api/office/gmail", { method: "POST", headers: { "x-mailbox-key": "a".repeat(43) }, body: { do: "check" } });
  check("a made-up Gmail key is refused", badKey.status === 401, `got ${badKey.status}`);
  for (const key of ["mail:not-mine", "task:not-mine"]) {
    const r = await req("/api/office/marks", { method: "POST", cookie: cookies.employee, body: { key, state: "done", title: "x" } });
    check(`marking somebody else's ${key.slice(0, 4)} is refused`, r.status === 404, `got ${r.status}`);
  }
  check("office lists carry no tax numbers", !/TaxPayer|\b\d{3}-\d{2}-\d{4}\b|\b\d{2}-\d{7}\b/.test(office.text));
  const mail = { kind: "repair", ref: "1", to: "someone@example.com", subject: "Test", text: "Hello" };
  for (const [what, patch] of [["a blank left in it", { text: "Rent is $____" }], ["two addresses", { to: "a@example.com, b@example.com" }], ["an unknown kind", { kind: "other" }], ["no text", { text: " " }]]) {
    const r = await req("/api/office/email", { method: "POST", cookie: cookies.employee, body: { ...mail, ...patch } });
    check(`office email with ${what} is refused`, r.status === 400, `got ${r.status}`);
  }

  // Notifying on assignment sends real email; only staff may trigger it.
  for (const role of ["resident", "owner", "vendor"]) {
    const r = await req("/api/notify/assignment", {
      method: "POST", cookie: cookies[role], body: { orderId: "WO-1" },
    });
    check(`${role} POST /api/notify/assignment → 403`, r.status === 403, `got ${r.status}`);
  }

  // Vacancies are deliberately open to every signed-in role — a resident
  // considering a move is the whole point — but never to anonymous callers.
  const resVac = await req("/api/buildium/vacancies", { cookie: cookies.resident });
  check("resident GET /api/buildium/vacancies → 200", resVac.status === 200, `got ${resVac.status}`);

  // Property photos are served to the roles that see property cards only.
  for (const role of ["resident", "vendor", "applicant"]) {
    const r = await req("/api/buildium/property-image?propertyId=1", { cookie: cookies[role] });
    check(`${role} GET /api/buildium/property-image → 403`, r.status === 403, `got ${r.status}`);
  }
  // 200 with bytes when a photo exists, 404 when it doesn't — never a redirect
  // to Buildium's signed link, which expires in 302s and would render blank.
  const empImg = await req("/api/buildium/property-image?propertyId=24816", { cookie: cookies.employee });
  check("employee property-image → 200 or 404, not a redirect",
    empImg.status === 200 || empImg.status === 404, `got ${empImg.status}`);

  // Writes. These matter far more now that they reach the broker's real account:
  // an unauthorised PATCH used to dirty an in-memory mock, and now alters a live
  // ticket belonging to a real resident.
  for (const role of ["owner", "vendor", "applicant"]) {
    const r = await req("/api/buildium/orders", {
      method: "POST", cookie: cookies[role], body: { title: "smoke test — must be refused" },
    });
    check(`${role} POST /api/buildium/orders → 403`, r.status === 403, `got ${r.status}`);
  }
  for (const role of ["resident", "owner", "applicant"]) {
    const r = await req("/api/buildium/orders/WO-1", {
      method: "PATCH", cookie: cookies[role], body: { status: "done" },
    });
    check(`${role} PATCH /api/buildium/orders/[id] → 403`, r.status === 403, `got ${r.status}`);
  }
  // A contractor may act on their own jobs and no one else's. Their first order
  // is theirs by construction (bootstrap already filtered to it); a job belonging
  // to someone else must be refused rather than silently applied.
  {
    const mine = (boot.vendor.orders || [])[0];
    const theirs = (boot.employee.orders || []).find((o) => o.vendorId != null && o.vendorId !== boot.vendor.me?.entity?.vendorId);
    if (theirs) {
      const r = await req(`/api/buildium/orders/${theirs.id}`, {
        method: "PATCH", cookie: cookies.vendor, body: { status: "done" },
      });
      check("vendor cannot modify another contractor's job", r.status === 403, `got ${r.status}`);
    } else {
      console.log("  skip vendor cross-job check — no other contractor's job in the sample");
    }
    if (mine) {
      // Reassignment is the office's call. Refused even on their own job — and it
      // has to be their own, because the ownership check above fires first and
      // would otherwise pass this test for the wrong reason.
      const r = await req(`/api/buildium/orders/${mine.id}`, {
        method: "PATCH", cookie: cookies.vendor, body: { vendorId: 999999 },
      });
      check("vendor cannot reassign a job to someone else", r.status === 403, `got ${r.status}`);
    } else {
      console.log("  skip vendor reassign check — this contractor has no jobs in the sample");
    }
  }

  // Inspection reports are evidence: employees manage, owners read, residents nothing.
  const matrix = [
    ["resident", 403, 403],
    ["owner", 200, 403],
    ["employee", 200, 200],
  ];
  for (const [role, expectGet, expectPost] of matrix) {
    const g = await req("/api/inspections", { cookie: cookies[role] });
    check(`${role} GET /api/inspections → ${expectGet}`, g.status === expectGet, `got ${g.status}`);

    // Employees are allowed to create, so only probe the refusal for the others —
    // a real POST here would write a junk report into the live database.
    if (expectPost !== 200) {
      const p = await req("/api/inspections", {
        method: "POST", cookie: cookies[role], body: { property: "smoke-test — must be refused" },
      });
      check(`${role} POST /api/inspections → ${expectPost}`, p.status === expectPost, `got ${p.status}`);
    }
  }
}

async function main() {
  console.log(`Fleming smoke test → ${BASE}`);
  await publicSafety();
  if (IS_LOCAL) await roleScoping();
  else console.log("\nRole scoping: skipped (demo accounts are locked out on a deployed URL, as they should be)");

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log("failed:");
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exit(1);
  }
}

main().catch((e) => { console.error("smoke test errored:", e.message); process.exit(1); });
