import { hashPassword } from "./auth.js";
import { config } from "./config.js";
import { execute, nowIso, queryOne, transaction } from "./db.js";

/**
 * Production bootstrap: create the initial administrator on an empty database
 * and the yearly complaint counter. No demo citizens, officials or complaints
 * are ever inserted, so a fresh deployment starts with real data only.
 */
export function seedDatabase() {
  const adminCount = queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'")?.count ?? 0;
  const counterName = `complaint-${new Date().getFullYear()}`;
  const counterCount =
    queryOne<{ count: number }>("SELECT COUNT(*) AS count FROM counters WHERE name = ?", [counterName])?.count ?? 0;
  if (adminCount > 0 && counterCount > 0) return { seeded: false };

  if (adminCount === 0 && !config.adminPassword) {
    throw new Error(
      "ADMIN_PASSWORD is required for the first production start so the initial administrator is not created with a default password."
    );
  }

  const at = nowIso();
  transaction(() => {
    if (adminCount === 0) {
      execute(
        `INSERT OR IGNORE INTO users (id, name, email, phone, password_hash, role, official_status, city, language, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'admin', 'approved', 'Hyderabad', 'en', 1, ?, ?)`,
        [
          "user-admin",
          "Municipal Administrator",
          config.adminEmail,
          "9000000000",
          hashPassword(config.adminPassword),
          at,
          at,
        ]
      );
    }

    if (counterCount === 0) {
      execute("INSERT INTO counters (name, value) VALUES (?, 0) ON CONFLICT(name) DO NOTHING", [counterName]);
    }
  });

  return { seeded: true };
}
