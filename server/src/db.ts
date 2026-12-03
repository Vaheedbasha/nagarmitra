import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { config } from "./config.js";

let dbInstance: DatabaseSync | null = null;

/**
 * Older databases restrict media.kind to photo/video, which rejects voice notes.
 * SQLite cannot alter a CHECK constraint, so rebuild the table and keep its rows.
 */
function migrateMediaKinds(database: DatabaseSync) {
  try {
    const table = database
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'media'")
      .get() as { sql?: string } | undefined;
    if (!table?.sql || table.sql.includes("'audio'")) return;

    database.exec("PRAGMA foreign_keys = OFF;");
    database.exec("BEGIN;");
    try {
      database.exec("ALTER TABLE media RENAME TO media_legacy;");
      database.exec(`
        CREATE TABLE media (
          id TEXT PRIMARY KEY,
          complaint_id TEXT REFERENCES complaints(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('photo','video','audio')),
          filename TEXT NOT NULL UNIQUE,
          mime TEXT NOT NULL,
          size INTEGER NOT NULL,
          original_name TEXT NOT NULL,
          uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL
        );
      `);
      database.exec(`
        INSERT INTO media (id, complaint_id, kind, filename, mime, size, original_name, uploaded_by, created_at)
        SELECT id, complaint_id, kind, filename, mime, size, original_name, uploaded_by, created_at FROM media_legacy;
      `);
      database.exec("DROP TABLE media_legacy;");
      database.exec("COMMIT;");
      database.exec("CREATE INDEX IF NOT EXISTS idx_media_complaint ON media(complaint_id);");
      console.log("[db] Migrated media table to support audio attachments.");
    } catch (error) {
      database.exec("ROLLBACK;");
      throw error;
    } finally {
      database.exec("PRAGMA foreign_keys = ON;");
    }
  } catch (error) {
    console.warn("[db] media kind migration skipped:", error);
  }
}

function initSchema(database: DatabaseSync) {
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("PRAGMA foreign_keys = ON;");
  database.exec("PRAGMA busy_timeout = 5000;");

  database.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('citizen','official','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  official_status TEXT CHECK (official_status IN ('pending','approved','rejected')),
  department TEXT,
  designation TEXT,
  ward TEXT,
  organisation TEXT,
  city TEXT,
  area TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  notify_email INTEGER NOT NULL DEFAULT 1,
  email_verified INTEGER NOT NULL DEFAULT 0,
  trust_score INTEGER NOT NULL DEFAULT 70,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS email_verifications (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS complaints (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  ai_summary TEXT NOT NULL DEFAULT '',
  ai_source TEXT NOT NULL DEFAULT 'rule-based',
  category TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted','review','progress','resolved')),
  priority TEXT NOT NULL CHECK (priority IN ('low','medium','high','critical')),
  score INTEGER NOT NULL,
  factors_json TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  address TEXT NOT NULL,
  area TEXT NOT NULL,
  ward TEXT,
  city TEXT NOT NULL,
  reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  base_upvotes INTEGER NOT NULL DEFAULT 0,
  photo TEXT,
  video TEXT,
  why_json TEXT NOT NULL DEFAULT '[]',
  resolution_note TEXT,
  escalated_to TEXT,
  escalation_sla TEXT,
  escalation_note TEXT,
  assigned_department TEXT,
  assigned_official TEXT,
  assigned_at TEXT,
  sla_due TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS timeline (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  label TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  current INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS confirmations (
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (complaint_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  badge TEXT NOT NULL DEFAULT 'Citizen',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS verification_decisions (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('approved','field_check','rejected')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  complaint_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  complaint_id TEXT REFERENCES complaints(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('photo','video','audio')),
  filename TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_complaints_city ON complaints(city);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON complaints(reporter_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_timeline_complaint ON timeline(complaint_id, seq);
CREATE INDEX IF NOT EXISTS idx_comments_complaint ON comments(complaint_id);
CREATE INDEX IF NOT EXISTS idx_media_complaint ON media(complaint_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

-- Automatic migration to real Indian cities
UPDATE complaints SET city = 'Hyderabad' WHERE city = 'Riverton' OR city IS NULL;
UPDATE complaints SET description = REPLACE(description, 'Riverton', 'Hyderabad') WHERE description LIKE '%Riverton%';
UPDATE complaints SET address = REPLACE(address, 'Riverton', 'Hyderabad') WHERE address LIKE '%Riverton%';
UPDATE complaints SET title = REPLACE(title, 'Riverton', 'Hyderabad') WHERE title LIKE '%Riverton%';
UPDATE users SET city = 'Hyderabad' WHERE city = 'Riverton' OR city IS NULL;
UPDATE users SET organisation = 'Greater Hyderabad Municipal Corporation (GHMC)' WHERE organisation LIKE '%Riverton%';
`);

  migrateMediaKinds(database);

  try {
    database.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;");
  } catch {}

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS email_verifications (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);
  } catch {}

  try {
    database.exec("UPDATE users SET email_verified = 1 WHERE role = 'admin' OR email IN ('ananya@nagarmitra.local', 'arjun.desai@nagarmitra.local');");
  } catch {}

  try {
    database.exec("UPDATE users SET language = 'en' WHERE language = 'te';");
  } catch {}

  try {
    // Ensure Arjun Desai exists as approved municipal official
    const arjun = database.prepare("SELECT id FROM users WHERE email = ?").get("arjun.desai@nagarmitra.local");
    const at = new Date().toISOString();
    if (!arjun) {
      database.prepare(`
        INSERT INTO users (id, name, email, phone, password_hash, role, official_status, department, designation, ward, organisation, city, email_verified, language, created_at, updated_at)
        VALUES ('user-official-1', 'Arjun Desai', 'arjun.desai@nagarmitra.local', '9000000010', 'demo-hash', 'official', 'approved', 'Roads & Public Works', 'Ward Engineer', 'Ward 4', 'Greater Hyderabad Municipal Corporation (GHMC)', 'Hyderabad', 1, 'en', ?, ?)
      `).run(at, at);
    } else {
      database.prepare("UPDATE users SET role = 'official', official_status = 'approved', email_verified = 1, language = 'en' WHERE email = 'arjun.desai@nagarmitra.local'").run();
    }
  } catch {}

  try {
    // Ensure rich extra dummy complaints exist
    const extraComplaints = [
      {
        id: "CF-2026-0151",
        title: "Severe waterlogging near Ameerpet Metro Station Exit 2",
        description: "Heavy rainwater accumulated under the metro stairway, blocking pedestrian access to the footpath. Commuters are forced to walk on the busy main road during peak traffic hours.",
        ai_summary: "Severe waterlogging obstructing metro exit pedestrian pathway. Urgent drainage suction required.",
        category: "water",
        status: "submitted",
        priority: "critical",
        score: 94,
        lat: 17.4375,
        lng: 78.4483,
        address: "Ameerpet Metro Station, Ward 5",
        area: "Ameerpet",
        ward: "Ward 5",
        city: "Hyderabad"
      },
      {
        id: "CF-2026-0152",
        title: "Uprooted Gulmohar tree blocking ambulance lane on Banjara Hills Road No. 12",
        description: "A large gulmohar tree fell during high winds, completely obstructing one lane of Road No. 12. It is causing severe bottlenecks for emergency hospital ambulances heading towards Care Hospital.",
        ai_summary: "Fallen tree blocking hospital arterial corridor. High emergency obstruction.",
        category: "roads",
        status: "progress",
        priority: "critical",
        score: 96,
        lat: 17.4156,
        lng: 78.4357,
        address: "Road No. 12, Banjara Hills, Ward 12",
        area: "Banjara Hills",
        ward: "Ward 12",
        city: "Hyderabad"
      },
      {
        id: "CF-2026-0153",
        title: "Damaged children playground equipment and broken swings at Jubilee Hills Sector 3",
        description: "Multiple iron swings have sheared bolts and rusted sharp edges in the neighborhood colony park. Two children suffered minor scrapes yesterday.",
        ai_summary: "Damaged playground equipment with sharp rusted metal in public park.",
        category: "infrastructure",
        status: "review",
        priority: "medium",
        score: 75,
        lat: 17.4319,
        lng: 78.4073,
        address: "Sector 3 Park, Jubilee Hills, Ward 10",
        area: "Jubilee Hills",
        ward: "Ward 10",
        city: "Hyderabad"
      },
      {
        id: "CF-2026-0154",
        title: "Commercial food waste burning behind Madhapur Food Street",
        description: "Bulk plastic containers and wet food waste are being burned illegally every evening behind the food stalls, producing dense acrid smoke that enters residential apartments.",
        ai_summary: "Illegal nighttime waste combustion producing toxic smoke near residential buildings.",
        category: "garbage",
        status: "submitted",
        priority: "high",
        score: 88,
        lat: 17.4483,
        lng: 78.3915,
        address: "Behind Food Street, Madhapur, Ward 7",
        area: "Madhapur",
        ward: "Ward 7",
        city: "Hyderabad"
      },
      {
        id: "CF-2026-0155",
        title: "Underground drainage manhole overflowing near Musheerabad Gandhi Hospital",
        description: "Sewage water has been overflowing from an open manhole onto the public pathway for 48 hours. GHMC emergency suction crew was dispatched and cleared the blockage.",
        ai_summary: "Sewage overflow on hospital approach road. Successfully desilted and resolved.",
        category: "drainage",
        status: "resolved",
        priority: "high",
        score: 85,
        lat: 17.4239,
        lng: 78.5028,
        address: "Gandhi Hospital Approach Road, Musheerabad, Ward 15",
        area: "Musheerabad",
        ward: "Ward 15",
        city: "Hyderabad",
        resolution_note: "Emergency super-sucker tanker deployed. Silt blockage removed and manhole cover recapped with safety seal."
      }
    ];

    const insertStmt = database.prepare(`
      INSERT OR IGNORE INTO complaints
      (id, title, description, ai_summary, ai_source, category, status, priority, score, factors_json, lat, lng, address, area, ward, city, reporter_id, is_demo, why_json, resolution_note, created_at, updated_at, base_upvotes)
      VALUES (?, ?, ?, ?, 'rule-based', ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, 'user-citizen-1', 1, '[]', ?, datetime('now', '-1 day'), datetime('now'), 15)
    `);

    for (const c of extraComplaints) {
      insertStmt.run(
        c.id, c.title, c.description, c.ai_summary, c.category, c.status, c.priority, c.score,
        c.lat, c.lng, c.address, c.area, c.ward, c.city, (c as any).resolution_note ?? ""
      );
    }
  } catch {}
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
    fs.mkdirSync(config.uploadDir, { recursive: true });
    dbInstance = new DatabaseSync(config.dbPath);
    initSchema(dbInstance);
  }
  return dbInstance;
}

export function reopenDb(): DatabaseSync {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {}
    dbInstance = null;
  }
  return getDb();
}

export const db: DatabaseSync = new Proxy({} as DatabaseSync, {
  get(_target, prop) {
    const instance = getDb();
    const value = (instance as any)[prop];
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export const nowIso = () => new Date().toISOString();
export const today = () => nowIso().slice(0, 10);
export const uid = () => randomUUID();

export function checkpointDatabase() {
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch (e) {
    console.warn("[db] Checkpoint notice:", e);
  }
}

export function queryAll<T = Record<string, unknown>>(
  sql: string,
  params: SQLInputValue[] = []
): T[] {
  return db.prepare(sql).all(...params) as unknown as T[];
}

export function queryOne<T = Record<string, unknown>>(
  sql: string,
  params: SQLInputValue[] = []
): T | undefined {
  return db.prepare(sql).get(...params) as unknown as T | undefined;
}

export function execute(sql: string, params: SQLInputValue[] = []) {
  return db.prepare(sql).run(...params);
}

export function transaction<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Sequential, human-readable complaint identifier, e.g. CF-2026-0148. */
export function nextComplaintId(): string {
  const year = new Date().getFullYear();
  const name = `complaint-${year}`;
  const row = queryOne<{ value: number }>("SELECT value FROM counters WHERE name = ?", [name]);
  let next = Math.max(row?.value ?? 147, 147);
  let id: string;
  // Seeded complaints and the counter can drift apart, so skip ids already taken.
  do {
    next += 1;
    id = `CF-${year}-${String(next).padStart(4, "0")}`;
  } while (queryOne("SELECT 1 AS one FROM complaints WHERE id = ?", [id]));
  execute(
    "INSERT INTO counters (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
    [name, next]
  );
  return id;
}
