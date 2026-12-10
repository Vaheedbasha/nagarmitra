import { Router } from "express";
import { requireAdmin, requireStaff } from "../auth.js";
import { execute, nowIso, queryAll, queryOne, transaction, uid } from "../db.js";
import { notifyStaff, notifyUser } from "../notifications.js";
import { audit, serializeComplaint, type ComplaintRow } from "../serialize.js";
import { explainScore, priorityFromScore, scoreFromFactors } from "../priority.js";
import { CATEGORY_IDS, STATUS_IDS, type StatusId } from "../types.js";
import { bad, isEmail, parseNumber, queryString, text } from "../validate.js";
import { isCloudConfigured, syncCloudDatabase, refreshIfNewer } from "../cloud-storage.js";

export const adminRouter = Router();

adminRouter.use(requireStaff);

function staffComplaint(id: string) {
  return queryOne<ComplaintRow>("SELECT * FROM complaints WHERE id = ?", [id]);
}

const STATUS_LABELS: Record<StatusId, string> = {
  submitted: "Submitted",
  review: "Under Review",
  progress: "In Progress",
  resolved: "Resolved",
};

/** Keeps the public timeline in step with the complaint's status. */
function moveTimeline(complaintId: string, status: StatusId, at: string) {
  const target = STATUS_IDS.indexOf(status);
  queryAll<{ id: string; seq: number }>("SELECT id, seq FROM timeline WHERE complaint_id = ? ORDER BY seq", [
    complaintId,
  ]).forEach((event) => {
    execute(
      "UPDATE timeline SET done = ?, current = ?, at = CASE WHEN seq <= ? AND done = 0 THEN ? ELSE at END WHERE id = ?",
      [event.seq <= target ? 1 : 0, event.seq === target ? 1 : 0, target, at, event.id]
    );
  });
}

async function syncIfCloud(label: string) {
  if (!isCloudConfigured()) return;
  try {
    await syncCloudDatabase();
  } catch (e) {
    console.warn(`[admin] ${label} sync error:`, e);
  }
}

adminRouter.get("/complaints", async (req, res) => {
  if (isCloudConfigured()) {
    try {
      await refreshIfNewer();
    } catch (e) {
      console.warn("[admin] refresh error:", e);
    }
  }
  const status = queryString(req, "status");
  const category = queryString(req, "category");
  const priority = queryString(req, "priority");
  const city = queryString(req, "city");
  const ward = queryString(req, "ward");
  const search = queryString(req, "q").trim();
  const page = Math.max(1, Number(queryString(req, "page") || 1));
  const pageSize = Math.min(100, Math.max(1, Number(queryString(req, "pageSize") || 25)));

  const where: string[] = [];
  const params: (string | number)[] = [];
  if (status && status !== "all") {
    where.push("status = ?");
    params.push(status);
  }
  if (category && category !== "all") {
    where.push("category = ?");
    params.push(category);
  }
  if (priority && priority !== "all") {
    where.push("priority = ?");
    params.push(priority);
  }
  if (city && city !== "all") {
    where.push("city = ?");
    params.push(city);
  }
  if (ward && ward !== "all") {
    where.push("ward = ?");
    params.push(ward);
  }
  if (search) {
    where.push("LOWER(id || ' ' || title || ' ' || address || ' ' || description) LIKE ?");
    params.push(`%${search.toLowerCase()}%`);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total =
    queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM complaints ${clause}`, params)?.count ?? 0;
  const rows = queryAll<ComplaintRow>(
    `SELECT * FROM complaints ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  res.json({
    items: rows.map((row) => serializeComplaint(row, req.user)),
    total,
    page,
    pageSize,
    hasMore: page * pageSize < total,
  });
});

adminRouter.get("/analytics", async (req, res) => {
  if (isCloudConfigured()) {
    try {
      await refreshIfNewer();
    } catch (e) {
      console.warn("[admin] analytics refresh error:", e);
    }
  }
  const totals = queryOne<Record<string, number>>(
    `SELECT COUNT(*) AS total,
       SUM(status = 'submitted') AS submitted,
       SUM(status = 'review') AS review,
       SUM(status = 'progress') AS progress,
       SUM(status = 'resolved') AS resolved,
       SUM(priority = 'critical') AS critical,
       SUM(priority = 'high') AS high
     FROM complaints`
  );

  const byStatus = queryAll<{ key: string; count: number }>(
    "SELECT status AS key, COUNT(*) AS count FROM complaints GROUP BY status"
  );
  const byCategory = queryAll<{ key: string; count: number }>(
    "SELECT category AS key, COUNT(*) AS count FROM complaints GROUP BY category ORDER BY count DESC"
  );
  const byPriority = queryAll<{ key: string; count: number }>(
    "SELECT priority AS key, COUNT(*) AS count FROM complaints GROUP BY priority"
  );
  const byWard = queryAll<{ key: string; count: number }>(
    "SELECT COALESCE(ward, 'Unassigned') AS key, COUNT(*) AS count FROM complaints GROUP BY key ORDER BY count DESC"
  );
  const byCity = queryAll<{ key: string; count: number }>(
    "SELECT city AS key, COUNT(*) AS count FROM complaints GROUP BY city ORDER BY count DESC"
  );
  const trend = queryAll<{ day: string; created: number; resolved: number }>(
    `SELECT d.day,
       (SELECT COUNT(*) FROM complaints c WHERE substr(c.created_at,1,10) = d.day) AS created,
       (SELECT COUNT(*) FROM complaints c WHERE c.status = 'resolved' AND substr(c.updated_at,1,10) = d.day) AS resolved
     FROM (SELECT DISTINCT substr(created_at,1,10) AS day FROM complaints
           UNION SELECT DISTINCT substr(updated_at,1,10) FROM complaints) d
     ORDER BY d.day ASC`
  ).slice(-30);

  const avg =
    queryOne<{ days: number | null }>(
      "SELECT AVG(julianday(updated_at) - julianday(created_at)) AS days FROM complaints WHERE status = 'resolved'"
    )?.days ?? null;
  const confirmations =
    queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM confirmations")?.count ?? 0;
  const overdue =
    queryOne<{ count: number }>(
      "SELECT COUNT(*) AS count FROM complaints WHERE sla_due IS NOT NULL AND sla_due < ? AND status <> 'resolved'",
      [nowIso()]
    )?.count ?? 0;
  const workload = queryAll<{ key: string; count: number }>(
    `SELECT COALESCE(assigned_department, 'Unassigned') AS key, COUNT(*) AS count
     FROM complaints WHERE status <> 'resolved' GROUP BY key ORDER BY count DESC LIMIT 8`
  );
  const recent = queryAll<ComplaintRow>("SELECT * FROM complaints ORDER BY created_at DESC LIMIT 6").map((row) =>
    serializeComplaint(row, req.user)
  );
  const pendingVerification =
    queryOne<{ count: number }>(
      `SELECT COUNT(*) AS count FROM complaints c
       WHERE NOT EXISTS (SELECT 1 FROM verification_decisions v WHERE v.complaint_id = c.id)`
    )?.count ?? 0;

  const total = totals?.total ?? 0;
  res.json({
    generatedAt: nowIso(),
    totals: {
      total,
      submitted: totals?.submitted ?? 0,
      review: totals?.review ?? 0,
      progress: totals?.progress ?? 0,
      resolved: totals?.resolved ?? 0,
      critical: totals?.critical ?? 0,
      high: totals?.high ?? 0,
      pendingVerification,
      confirmations,
      overdue,
    },
    resolutionRate: total ? Math.round(((totals?.resolved ?? 0) / total) * 100) : 0,
    avgResolutionDays: avg === null ? null : Math.round(avg * 10) / 10,
    byStatus,
    byCategory,
    byPriority,
    byWard,
    byCity,
    trend,
    workload,
    recent,
  });
});

adminRouter.get("/verification", async (req, res) => {
  if (isCloudConfigured()) {
    try {
      await refreshIfNewer();
    } catch (e) {
      console.warn("[admin] verification refresh error:", e);
    }
  }
  const tab = queryString(req, "tab") || "pending";
  const latest = `(SELECT decision FROM verification_decisions v WHERE v.complaint_id = c.id ORDER BY created_at DESC LIMIT 1)`;
  const clause =
    tab === "pending"
      ? `WHERE ${latest} IS NULL`
      : `WHERE ${latest} = ?`;
  const rows = queryAll<ComplaintRow>(
    `SELECT c.* FROM complaints c ${clause} ORDER BY c.created_at DESC LIMIT 100`,
    tab === "pending" ? [] : [tab]
  );
  const counts = {
    pending:
      queryOne<{ count: number }>(
        `SELECT COUNT(*) AS count FROM complaints c WHERE ${latest} IS NULL`
      )?.count ?? 0,
    approved: queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM complaints c WHERE ${latest} = 'approved'`)?.count ?? 0,
    field_check:
      queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM complaints c WHERE ${latest} = 'field_check'`)?.count ?? 0,
    rejected: queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM complaints c WHERE ${latest} = 'rejected'`)?.count ?? 0,
  };
  const decisions = queryAll<Record<string, any>>(
    `SELECT v.*, u.name AS admin_name FROM verification_decisions v
     JOIN users u ON u.id = v.admin_id ORDER BY v.created_at DESC LIMIT 50`
  );
  res.json({
    tab,
    counts,
    items: rows.map((row) => serializeComplaint(row, req.user)),
    decisions: decisions.map((row) => ({
      id: row.id,
      complaintId: row.complaint_id,
      decision: row.decision,
      note: row.note,
      admin: row.admin_name,
      createdAt: row.created_at,
    })),
  });
});

adminRouter.post("/complaints/:id/verification", async (req, res) => {
  const row = staffComplaint(String(req.params.id));
  if (!row) return bad(res, 404, "Complaint not found");
  const decision = text(req.body?.decision, 20);
  if (!["approved", "field_check", "rejected"].includes(decision))
    return bad(res, 400, "Decision must be approved, field_check or rejected.");
  const note = text(req.body?.note, 600);

  transaction(() => {
    execute(
      "INSERT INTO verification_decisions (id, complaint_id, admin_id, decision, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [uid(), row.id, req.user!.id, decision, note, nowIso()]
    );
    const at = nowIso();
    const startsReview = decision !== "rejected" && row.status === "submitted";
    execute(
      `UPDATE complaints SET status = ?, invalid_at = ?, updated_at = ? WHERE id = ?`,
      [startsReview ? "review" : row.status, decision === "rejected" ? at : null, at, row.id]
    );
    if (startsReview) moveTimeline(row.id, "review", at);
    execute(
      "INSERT INTO notifications (id, user_id, complaint_id, type, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        uid(),
        row.reporter_id,
        row.id,
        "verification",
        `Verification update for ${row.id}`,
        decision === "approved"
          ? "Your report was verified by the municipal team."
          : decision === "field_check"
            ? "A field check has been scheduled for your report."
            : "Your report was reviewed and marked invalid.",
        nowIso(),
      ]
    );
  });
  audit(req.user!.id, "complaint.verification", "complaint", row.id, { decision });
  if (isCloudConfigured()) {
    try {
      await syncCloudDatabase();
    } catch (e) {
      console.warn("[admin] verification sync error:", e);
    }
  }
  res.json({ complaint: serializeComplaint(staffComplaint(row.id)!, req.user) });
});

adminRouter.patch("/complaints/:id", async (req, res) => {
  const row = staffComplaint(String(req.params.id));
  if (!row) return bad(res, 404, "Complaint not found");

  const status = text(req.body?.status, 20);
  const resolutionNote = text(req.body?.resolutionNote, 1000);
  const department = text(req.body?.assignedDepartment, 120);
  const official = text(req.body?.assignedOfficial, 120);
  const escalateTo = text(req.body?.escalateTo, 160);
  const escalationSla = text(req.body?.escalationSla, 80);
  const escalationNote = text(req.body?.escalationNote, 600);
  const slaDays = parseNumber(req.body?.slaDays, 1, 90);
  const note = text(req.body?.note, 600);
  const category = text(req.body?.category, 40);
  const aiSummary = text(req.body?.aiSummary, 1000);
  const severity = parseNumber(req.body?.severity, 0, 100);

  if (category && !(CATEGORY_IDS as string[]).includes(category)) return bad(res, 400, "Invalid category.");
  if (req.body?.aiSummary !== undefined && aiSummary.length < 5)
    return bad(res, 400, "Write a summary of at least 5 characters.");
  if (status && !STATUS_IDS.includes(status as StatusId))
    return bad(res, 400, "Invalid status.");
  if (status === "resolved" && resolutionNote.length < 5)
    return bad(res, 400, "Add resolution notes before closing a complaint.");

  const at = nowIso();
  transaction(() => {
    const updates: string[] = ["updated_at = ?"];
    const values: (string | number | null)[] = [at];

    if (status) {
      updates.push("status = ?");
      values.push(status);
      if (status === "resolved" && resolutionNote) {
        updates.push("resolution_note = ?");
        values.push(resolutionNote);
      }
      moveTimeline(row.id, status as StatusId, at);
      if (status === "resolved" && resolutionNote) {
        execute(
          "UPDATE timeline SET note = ? WHERE complaint_id = ? AND status = 'resolved'",
          [resolutionNote, row.id]
        );
      }
    }

    if (department) {
      updates.push("assigned_department = ?", "assigned_at = ?");
      values.push(department, at);
    }
    if (official) {
      updates.push("assigned_official = ?");
      values.push(official);
    }
    if (slaDays !== null) {
      updates.push("sla_due = ?");
      values.push(new Date(Date.now() + slaDays * 86_400_000).toISOString());
    }
    if (escalateTo) {
      updates.push("escalated_to = ?", "escalation_sla = ?", "escalation_note = ?");
      values.push(escalateTo, escalationSla || "Urgent 24hr", escalationNote);
      if (!status && row.status === "submitted") {
        updates.push("status = ?");
        values.push("review");
        moveTimeline(row.id, "review", at);
      }
    }
    if (status || escalateTo) updates.push("invalid_at = NULL");

    if (category || aiSummary || severity !== null) {
      const factors = JSON.parse(row.factors_json);
      if (category) {
        updates.push("category = ?");
        values.push(category);
      }
      if (aiSummary) {
        updates.push("ai_summary = ?");
        values.push(aiSummary);
      }
      if (severity !== null) {
        factors.severity = Math.round(severity);
        const score = scoreFromFactors(factors);
        const priority = priorityFromScore(score);
        updates.push("factors_json = ?", "score = ?", "priority = ?", "why_json = ?");
        values.push(JSON.stringify(factors), score, priority, JSON.stringify(explainScore(factors, score, priority)));
      }
      updates.push("ai_edited_at = ?");
      values.push(at);
    }
    execute(`UPDATE complaints SET ${updates.join(", ")} WHERE id = ?`, [...values, row.id]);

    if (note) {
      execute(
        "INSERT INTO comments (id, complaint_id, user_id, text, badge, created_at) VALUES (?, ?, ?, ?, 'Municipal team', ?)",
        [uid(), row.id, req.user!.id, note, at]
      );
    }

    const title = status
      ? `Complaint ${row.id} moved to ${STATUS_LABELS[status as StatusId]}`
      : escalateTo
        ? `Complaint ${row.id} escalated`
        : `Complaint ${row.id} updated`;
    execute(
      "INSERT INTO notifications (id, user_id, complaint_id, type, title, body, created_at) VALUES (?, ?, ?, 'status_update', ?, ?, ?)",
      [
        uid(),
        row.reporter_id,
        row.id,
        title,
        resolutionNote ||
          note ||
          (department ? `Assigned to ${department}.` : "The municipal team updated your report."),
        at,
      ]
    );
  });

  audit(req.user!.id, "complaint.staff_update", "complaint", row.id, {
    status: status || undefined,
    department: department || undefined,
    escalated: Boolean(escalateTo),
  });
  if (status || escalateTo || department) {
    notifyStaff({
      complaintId: row.id,
      type: "status_change",
      title: `Updated ${row.id}`,
      body: [status && `status ${status}`, department && `assigned ${department}`, escalateTo && `escalated to ${escalateTo}`]
        .filter(Boolean)
        .join(" · "),
    });
  }
  if (isCloudConfigured()) {
    try {
      await syncCloudDatabase();
    } catch (e) {
      console.warn("[admin] staff_update sync error:", e);
    }
  }
  res.json({ complaint: serializeComplaint(staffComplaint(row.id)!, req.user) });
});

/** Staff-only working notes. They are never shown to citizens. */
adminRouter.post("/complaints/:id/notes", async (req, res) => {
  const row = staffComplaint(String(req.params.id));
  if (!row) return bad(res, 404, "Complaint not found");
  const note = text(req.body?.text, 600);
  if (note.length < 2) return bad(res, 400, "Write a note first.");

  execute("INSERT INTO staff_notes (id, complaint_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)", [
    uid(),
    row.id,
    req.user!.id,
    note,
    nowIso(),
  ]);
  audit(req.user!.id, "complaint.staff_note", "complaint", row.id);
  await syncIfCloud("staff note");
  res.status(201).json({ complaint: serializeComplaint(row, req.user) });
});

function readSettings() {
  const stored = new Map(
    queryAll<{ key: string; value: string }>("SELECT key, value FROM settings").map((item) => [item.key, item.value])
  );
  return {
    municipalityName: stored.get("municipalityName") ?? "",
    contactEmail: stored.get("contactEmail") ?? "",
    reviewTargetHours: Number(stored.get("reviewTargetHours") ?? 48),
  };
}

adminRouter.get("/settings", (_req, res) => {
  res.json({ settings: readSettings() });
});

adminRouter.patch("/settings", requireAdmin, async (req, res) => {
  const municipalityName = text(req.body?.municipalityName, 160);
  const contactEmail = text(req.body?.contactEmail, 160);
  const hours = parseNumber(req.body?.reviewTargetHours, 1, 720);
  if (contactEmail && !isEmail(contactEmail)) return bad(res, 400, "Enter a valid contact email.");
  if (hours === null) return bad(res, 400, "Enter the review target in hours.");

  transaction(() => {
    for (const [key, value] of Object.entries({
      municipalityName,
      contactEmail,
      reviewTargetHours: String(Math.round(hours)),
    })) {
      execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [
        key,
        value,
      ]);
    }
  });
  audit(req.user!.id, "settings.update", "settings", "operations");
  await syncIfCloud("settings");
  res.json({ settings: readSettings() });
});

adminRouter.get("/official-requests", requireAdmin, (_req, res) => {
  const rows = queryAll<Record<string, any>>(
    "SELECT id, name, email, phone, department, designation, ward, organisation, official_status, created_at FROM users WHERE role = 'official' ORDER BY created_at DESC"
  );
  res.json({
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      department: row.department,
      designation: row.designation,
      ward: row.ward,
      organisation: row.organisation,
      status: row.official_status,
      createdAt: row.created_at,
    })),
  });
});

adminRouter.post("/official-requests/:id/decision", requireAdmin, async (req, res) => {
  const decision = text(req.body?.decision, 20);
  if (!["approved", "rejected"].includes(decision)) return bad(res, 400, "Invalid decision.");
  const user = queryOne<{ id: string; role: string; name: string }>(
    "SELECT id, role, name FROM users WHERE id = ?",
    [String(req.params.id)]
  );
  if (!user || user.role !== "official") return bad(res, 404, "Official request not found");

  execute("UPDATE users SET official_status = ?, updated_at = ? WHERE id = ?", [
    decision,
    nowIso(),
    user.id,
  ]);
  notifyUser(user.id, {
    type: "official_decision",
    title: decision === "approved" ? "Staff access approved" : "Staff access request declined",
    body:
      decision === "approved"
        ? "You can now access the municipal operations console."
        : "An administrator declined this request. Contact your municipal IT desk for details.",
  });
  audit(req.user!.id, `official.${decision}`, "user", user.id);
  if (isCloudConfigured()) {
    try {
      await syncCloudDatabase();
    } catch (e) {
      console.warn("[admin] official decision sync error:", e);
    }
  }
  res.json({ ok: true, status: decision });
});

adminRouter.get("/audit", requireAdmin, (_req, res) => {
  const rows = queryAll<Record<string, any>>(
    `SELECT a.*, u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.created_at DESC LIMIT 100`
  );
  res.json({
    items: rows.map((row) => ({
      id: row.id,
      actor: row.actor ?? "system",
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      at: row.created_at,
    })),
  });
});
