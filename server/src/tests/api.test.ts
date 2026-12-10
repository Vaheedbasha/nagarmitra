import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// Use an isolated database so tests never touch development data.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nagarmitra-test-"));
process.env.DATABASE_PATH = path.join(tempDir, "test.db");
process.env.UPLOAD_DIR = path.join(tempDir, "uploads");
process.env.NODE_ENV = "test";
process.env.ADMIN_PASSWORD = "Admin@12345";
delete process.env.AI_API_KEY;
delete process.env.SESSION_SECRET;

const { createApp } = await import("../app.js");
const { seedDatabase } = await import("../seed.js");
const { db } = await import("../db.js");

seedDatabase();
const app = createApp();
let server: import("node:http").Server;
let base = "";

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  server?.close();
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function call(pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  return { status: response.status, json: (await response.json()) as any };
}

let adminToken = "";
let citizenToken = "";
let citizenEmail = "";
let complaintId = "";

test("health reports a working database and unconfigured AI", async () => {
  const response = await call("/api/health");
  assert.equal(response.status, 200);
  assert.equal(response.json.database, "ok");
  assert.equal(response.json.aiConfigured, false);
});

test("administrator can sign in", async () => {
  const response = await call("/api/auth/login", {
    method: "POST",
    body: { identifier: "admin@nagarmitra.local", password: "Admin@12345" },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.user.role, "admin");
  adminToken = response.json.token;
  assert.ok(adminToken);
});

test("wrong password is rejected", async () => {
  const response = await call("/api/auth/login", {
    method: "POST",
    body: { identifier: "admin@nagarmitra.local", password: "not-the-password" },
  });
  assert.equal(response.status, 401);
});

test("a fresh database starts without sample complaints", async () => {
  const response = await call("/api/complaints");
  assert.equal(response.status, 200);
  assert.equal(response.json.items.length, 0);
});

test("citizen registration creates a citizen session", async () => {
  const response = await call("/api/auth/register", {
    method: "POST",
    body: {
      name: "Test Citizen",
      email: (citizenEmail = `citizen-${Date.now()}@example.com`),
      phone: `7${Date.now().toString().slice(-9)}`,
      password: "Testing12345",
      city: "Hyderabad",
    },
  });
  assert.equal(response.status, 201);
  assert.equal(response.json.user.role, "citizen");
  citizenToken = response.json.token;
});

test("citizens cannot reach staff endpoints", async () => {
  const response = await call("/api/admin/analytics", { token: citizenToken });
  assert.equal(response.status, 403);
});

test("anonymous users cannot create complaints", async () => {
  const response = await call("/api/complaints", {
    method: "POST",
    body: { title: "Anonymous attempt", description: "x".repeat(40) },
  });
  assert.equal(response.status, 401);
});

test("complaint creation validates input", async () => {
  const response = await call("/api/complaints", {
    method: "POST",
    token: citizenToken,
    body: { title: "short", description: "too short", category: "roads" },
  });
  assert.equal(response.status, 400);
});

test("complaint creation persists and returns an identifier", async () => {
  const response = await call("/api/complaints", {
    method: "POST",
    token: citizenToken,
    body: {
      title: "Overflowing drain beside the test school",
      description: "Sewage has overflowed onto the footpath for three days near the school gate.",
      category: "drainage",
      severity: "high",
      location: "School Road, Ward 4",
      city: "Hyderabad",
      lat: 17.4021,
      lng: 78.4702,
    },
  });
  assert.equal(response.status, 201);
  assert.match(response.json.complaint.id, /^CF-\d{4}-\d{4}$/);
  complaintId = response.json.complaint.id;
});

test("complaint responses never expose reporter identity", async () => {
  const response = await call("/api/complaints");
  assert.equal(response.json.items[0].id, complaintId);
  const payload = JSON.stringify(response.json);
  for (const forbidden of ["Test Citizen", citizenEmail]) {
    assert.equal(payload.includes(forbidden), false, `leaked ${forbidden}`);
  }
  assert.equal(response.json.items[0].reporter.name, undefined);
});

test("my reports contains only the caller's complaint", async () => {
  const response = await call("/api/complaints?mine=true", { token: citizenToken });
  assert.equal(response.status, 200);
  assert.equal(response.json.items.length, 1);
  assert.equal(response.json.items[0].id, complaintId);
});

test("citizens cannot confirm their own report", async () => {
  const response = await call(`/api/complaints/${complaintId}/confirm`, {
    method: "POST",
    token: citizenToken,
  });
  assert.equal(response.status, 409);
});

test("staff can update status and the change persists", async () => {
  const update = await call(`/api/admin/complaints/${complaintId}`, {
    method: "PATCH",
    token: adminToken,
    body: { status: "progress", note: "Crew dispatched for desilting." },
  });
  assert.equal(update.status, 200);
  assert.equal(update.json.complaint.status, "progress");

  const refetched = await call(`/api/complaints/${complaintId}`);
  assert.equal(refetched.json.complaint.status, "progress");
  assert.equal(JSON.stringify(refetched.json).includes("Test Citizen"), false);
});

test("verification decisions are stored and counted", async () => {
  const decision = await call(`/api/admin/complaints/${complaintId}/verification`, {
    method: "POST",
    token: adminToken,
    body: { decision: "field_check", note: "Send a field officer." },
  });
  assert.equal(decision.status, 200);

  const queue = await call("/api/admin/verification?tab=field_check", { token: adminToken });
  assert.equal(queue.status, 200);
  assert.ok(queue.json.items.some((item: any) => item.id === complaintId));
  assert.ok(queue.json.decisions.some((entry: any) => entry.complaintId === complaintId));
});

test("notifications are created for staff and can be marked read", async () => {
  const list = await call("/api/notifications", { token: adminToken });
  assert.equal(list.status, 200);
  assert.ok(list.json.items.length > 0);
  assert.ok(list.json.unread > 0);

  const first = list.json.items[0];
  const read = await call(`/api/notifications/${first.id}/read`, { method: "POST", token: adminToken });
  assert.equal(read.status, 200);

  const all = await call("/api/notifications/read-all", { method: "POST", token: adminToken });
  assert.equal(all.json.unread, 0);
});

test("official registration starts pending and gains no staff access", async () => {
  const email = `official-${Date.now()}@example.org`;
  const response = await call("/api/auth/register-official", {
    method: "POST",
    body: {
      name: "Pending Official",
      email,
      phone: `8${Date.now().toString().slice(-9)}`,
      password: "Testing12345",
      department: "Water Supply",
      designation: "Assistant Engineer",
      ward: "Ward 2",
      organisation: "RMC",
    },
  });
  assert.equal(response.status, 201);
  assert.equal(response.json.status, "pending");

  const login = await call("/api/auth/login", {
    method: "POST",
    body: { identifier: email, password: "Testing12345" },
  });
  assert.equal(login.status, 200);
  assert.equal(login.json.pendingApproval, true);

  const blocked = await call("/api/admin/complaints", { token: login.json.token });
  assert.equal(blocked.status, 403);

  const deletion = await call(`/api/complaints/${complaintId}`, { method: "DELETE", token: login.json.token });
  assert.equal(deletion.status, 403);

  const comment = await call(`/api/complaints/${complaintId}/comments`, {
    method: "POST",
    token: login.json.token,
    body: { text: "Looks fixed to me." },
  });
  assert.equal(comment.status, 201);
  assert.equal(comment.json.complaint.comments.at(-1).author, "Citizen");
});

test("AI triage reports not-configured instead of returning fake output", async () => {
  const response = await call("/api/ai/triage", {
    method: "POST",
    token: citizenToken,
    body: { text: "The streetlight outside my house has been broken for a week." },
  });
  assert.equal(response.status, 503);
  assert.equal(response.json.configured, false);
});

test("analytics are computed from database records", async () => {
  const response = await call("/api/admin/analytics", { token: adminToken });
  assert.equal(response.status, 200);
  assert.equal(response.json.totals.total, 1);
  assert.ok(Array.isArray(response.json.byCategory));
  assert.ok(response.json.byCategory.every((entry: any) => typeof entry.count === "number"));
});

/** The complaint as a signed-out visitor, its reporter and an administrator each receive it. */
async function viewsOf(id: string) {
  const [visitor, reporter, staff] = await Promise.all(
    [undefined, citizenToken, adminToken].map(async (token) => (await call(`/api/complaints/${id}`, { token })).json.complaint)
  );
  return { visitor, reporter, staff };
}

async function fileReport(title: string) {
  const response = await call("/api/complaints", {
    method: "POST",
    token: citizenToken,
    body: {
      title,
      description: "A description that is comfortably longer than the minimum length.",
      category: "roads",
      location: "Plot #12, Madhapur",
      city: "Hyderabad",
      lat: 17.4,
      lng: 78.4,
    },
  });
  assert.equal(response.status, 201);
  return response.json.complaint.id as string;
}

const timelineStage = (complaint: any) => complaint.timeline.find((event: any) => event.current)?.status;

test("dispatch instructions, officer names and internal notes reach staff only", async () => {
  const id = await fileReport("Report used for the privacy test");
  const escalated = await call(`/api/admin/complaints/${id}`, {
    method: "PATCH",
    token: adminToken,
    body: { escalateTo: "@GHMCRoads", escalationNote: "secret-dispatch", assignedOfficial: "secret-officer" },
  });
  assert.equal(escalated.status, 200);
  const noted = await call(`/api/admin/complaints/${id}/notes`, {
    method: "POST",
    token: adminToken,
    body: { text: "secret-note" },
  });
  assert.equal(noted.status, 201);

  const { visitor, reporter, staff } = await viewsOf(id);
  for (const view of [visitor, reporter]) {
    assert.equal(JSON.stringify(view).includes("secret-"), false);
  }
  assert.equal(staff.escalationNote, "secret-dispatch");
  assert.equal(staff.assignedOfficial, "secret-officer");
  assert.equal(staff.staffNotes[0].text, "secret-note");
  assert.equal(JSON.stringify((await call("/api/complaints")).json).includes("secret-"), false);

  const refused = await call(`/api/admin/complaints/${id}/notes`, {
    method: "POST",
    token: citizenToken,
    body: { text: "citizen note" },
  });
  assert.equal(refused.status, 403);

  assert.equal(visitor.status, "review");
  assert.equal(timelineStage(visitor), "review");
});

test("a field check keeps the dispatch instruction", async () => {
  const id = await fileReport("Report used for the field check test");
  await call(`/api/admin/complaints/${id}`, {
    method: "PATCH",
    token: adminToken,
    body: { escalateTo: "@GHMCRoads", escalationNote: "bring a ladder" },
  });
  await call(`/api/admin/complaints/${id}/verification`, {
    method: "POST",
    token: adminToken,
    body: { decision: "field_check" },
  });
  assert.equal((await viewsOf(id)).staff.escalationNote, "bring a ladder");
});

test("an invalid report is labelled until staff reopen it", async () => {
  const id = await fileReport("Report used for the invalid test");
  const decide = (decision: string) =>
    call(`/api/admin/complaints/${id}/verification`, { method: "POST", token: adminToken, body: { decision } });

  await decide("rejected");
  assert.equal((await viewsOf(id)).visitor.invalid, true);

  await call(`/api/admin/complaints/${id}`, { method: "PATCH", token: adminToken, body: { status: "review" } });
  assert.equal((await viewsOf(id)).visitor.invalid, false);

  await decide("rejected");
  await decide("approved");
  assert.equal((await viewsOf(id)).visitor.invalid, false);
});

test("approving a report moves its timeline forward", async () => {
  const id = await fileReport("Report used for the timeline test");
  await call(`/api/admin/complaints/${id}/verification`, {
    method: "POST",
    token: adminToken,
    body: { decision: "approved" },
  });
  const { visitor } = await viewsOf(id);
  assert.equal(visitor.status, "review");
  assert.equal(timelineStage(visitor), "review");
});

test("staff edits to summary, category and severity are saved and rescored", async () => {
  const id = await fileReport("Report used for the summary test");
  const before = (await viewsOf(id)).staff;
  const edit = await call(`/api/admin/complaints/${id}`, {
    method: "PATCH",
    token: adminToken,
    body: { category: "electricity", aiSummary: "Corrected by operations.", severity: 100 },
  });
  assert.equal(edit.status, 200);

  const { visitor } = await viewsOf(id);
  assert.equal(visitor.category, "electricity");
  assert.equal(visitor.aiSummary, "Corrected by operations.");
  assert.equal(visitor.factors.severity, 100);
  assert.ok(visitor.score > before.score);
  assert.equal(visitor.aiEdited, true);

  const invalidCategory = await call(`/api/admin/complaints/${id}`, {
    method: "PATCH",
    token: adminToken,
    body: { category: "nonsense" },
  });
  assert.equal(invalidCategory.status, 400);
});

test("settings are saved and only an administrator can change them", async () => {
  const body = { municipalityName: "Test Corporation", contactEmail: "ops@example.com", reviewTargetHours: 24 };
  assert.equal((await call("/api/admin/settings", { method: "PATCH", token: citizenToken, body })).status, 403);
  assert.equal((await call("/api/admin/settings", { method: "PATCH", token: adminToken, body })).status, 200);
  assert.deepEqual((await call("/api/admin/settings", { token: adminToken })).json.settings, body);
});

test("the reporter is notified of a status change", async () => {
  const id = await fileReport("Report used for the notification test");
  await call(`/api/admin/complaints/${id}`, { method: "PATCH", token: adminToken, body: { status: "progress" } });
  const list = await call("/api/notifications", { token: citizenToken });
  assert.ok(list.json.items.some((item: any) => item.complaintId === id && item.title.includes("In Progress")));
});

test("unknown API routes return JSON 404", async () => {
  const response = await call("/api/does-not-exist");
  assert.equal(response.status, 404);
  assert.equal(typeof response.json.error, "string");
});

test("an email address and phone number are not enough to reset a password", async () => {
  const response = await call("/api/auth/recover-account", {
    method: "POST",
    body: { email: "admin@nagarmitra.local", phone: "9000000000", password: "Changed12345" },
  });
  assert.equal(response.status, 404);
});

test("a reset token that the server did not issue is rejected", async () => {
  const payload = Buffer.from(JSON.stringify({ u: "user-admin", t: "reset", exp: Date.now() + 60_000 })).toString("base64url");
  const forged = `${payload}.${createHmac("sha256", "Admin@12345").update(payload).digest("base64url")}`;
  const response = await call("/api/auth/reset-password", {
    method: "POST",
    body: { token: forged, password: "Changed12345" },
  });
  assert.equal(response.status, 400);
});

test("an issued reset token works exactly once", async () => {
  const user = db.prepare("SELECT id FROM users WHERE email = ?").get(citizenEmail) as { id: string };
  const token = "test-reset-token";
  db.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)").run(
    createHash("sha256").update(token).digest("hex"),
    user.id,
    new Date(Date.now() + 60_000).toISOString()
  );
  const body = { token, password: "Changed12345" };
  assert.equal((await call("/api/auth/reset-password", { method: "POST", body })).status, 200);
  assert.equal((await call("/api/auth/reset-password", { method: "POST", body })).status, 400);
});

test("forgot password answers the same for known and unknown addresses", async () => {
  const known = await call("/api/auth/forgot-password", { method: "POST", body: { email: citizenEmail } });
  const unknown = await call("/api/auth/forgot-password", { method: "POST", body: { email: "nobody@example.com" } });
  assert.equal(known.status, 200);
  assert.deepEqual(known.json, unknown.json);
});

// Keep last: it uses up the login allowance for this client.
test("repeated login attempts are rate limited", async () => {
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const response = await call("/api/auth/login", {
      method: "POST",
      body: { identifier: "admin@nagarmitra.local", password: "not-the-password" },
    });
    statuses.push(response.status);
  }
  assert.equal(statuses[0], 401);
  assert.equal(statuses.at(-1), 429);
});
