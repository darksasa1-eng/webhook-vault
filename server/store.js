import Database from "better-sqlite3";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

export class Store {
  constructor(path = ":memory:", { maxEvents = 1000, retentionDays = 7 } = {}) {
    if (path !== ":memory:")
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new Database(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.pragma("secure_delete = ON");
    this.db.pragma("busy_timeout = 3000");
    const version = this.db.pragma("user_version", { simple: true });
    if (version > 1) {
      this.db.close();
      throw new Error("Unsupported database version.");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS inboxes (id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, inbox_id TEXT NOT NULL REFERENCES inboxes(id) ON DELETE CASCADE, method TEXT NOT NULL, label TEXT NOT NULL, signature TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_recent ON events(created_at DESC);
      CREATE INDEX IF NOT EXISTS events_inbox ON events(inbox_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS replays (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, status INTEGER NOT NULL, latency_ms INTEGER NOT NULL, created_at TEXT NOT NULL);
    `);
    this.db.pragma("user_version = 1");
    this.maxEvents = maxEvents;
    this.retentionDays = retentionDays;
    this.prune();
  }

  inboxes() {
    return this.db
      .prepare(
        "SELECT i.*, (SELECT COUNT(*) FROM events e WHERE e.inbox_id = i.id) AS count FROM inboxes i ORDER BY i.created_at, i.rowid",
      )
      .all();
  }

  createInbox(name) {
    if (this.inboxes().length >= 20)
      throw new Error("The 20-inbox limit has been reached.");
    const inbox = {
      id: randomUUID(),
      name,
      token: randomBytes(24).toString("hex"),
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        "INSERT INTO inboxes (id, name, token, created_at) VALUES (@id, @name, @token, @created_at)",
      )
      .run(inbox);
    return inbox;
  }

  inbox(id) {
    return this.db.prepare("SELECT * FROM inboxes WHERE id = ?").get(id);
  }
  deleteInbox(id) {
    return this.db.prepare("DELETE FROM inboxes WHERE id = ?").run(id).changes;
  }
  rotateToken(id) {
    const token = randomBytes(24).toString("hex");
    this.db.prepare("UPDATE inboxes SET token = ? WHERE id = ?").run(token, id);
    return this.inbox(id);
  }

  addEvent(inboxId, input) {
    const event = {
      id: randomUUID(),
      inbox_id: inboxId,
      method: input.method,
      label: input.label,
      signature: input.signature,
      size: input.size,
      created_at: new Date().toISOString(),
      data: JSON.stringify(input),
    };
    this.db
      .prepare(
        "INSERT INTO events (id, inbox_id, method, label, signature, size, created_at, data) VALUES (@id, @inbox_id, @method, @label, @signature, @size, @created_at, @data)",
      )
      .run(event);
    this.prune();
    return this.event(event.id);
  }

  prune() {
    const cutoff = new Date(
      Date.now() - this.retentionDays * 86400000,
    ).toISOString();
    this.db.prepare("DELETE FROM events WHERE created_at < ?").run(cutoff);
    this.db
      .prepare(
        "DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)",
      )
      .run(this.maxEvents);
  }

  list({
    inbox = "",
    query = "",
    signature = "",
    limit = 100,
    offset = 0,
  } = {}) {
    this.prune();
    const where = `WHERE (? = '' OR inbox_id = ?) AND (? = '' OR instr(lower(label), lower(?)) > 0 OR instr(lower(method), lower(?)) > 0) AND (? = '' OR signature = ?)`;
    const parameters = [
      inbox,
      inbox,
      query,
      query,
      query,
      signature,
      signature,
    ];
    const events = this.db
      .prepare(
        `SELECT id, inbox_id, method, label, signature, size, created_at FROM events ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...parameters, limit, offset);
    const total = this.db
      .prepare(`SELECT COUNT(*) AS count FROM events ${where}`)
      .get(...parameters).count;
    return { events, total };
  }

  event(id) {
    const row = this.db.prepare("SELECT * FROM events WHERE id = ?").get(id);
    if (!row) return null;
    const { data, ...meta } = row;
    return {
      ...JSON.parse(data),
      ...meta,
      replays: this.db
        .prepare(
          "SELECT id, status, latency_ms, created_at FROM replays WHERE event_id = ? ORDER BY created_at DESC",
        )
        .all(id),
    };
  }

  deleteEvent(id) {
    return this.db.prepare("DELETE FROM events WHERE id = ?").run(id).changes;
  }
  clear(inbox = "") {
    return inbox
      ? this.db.prepare("DELETE FROM events WHERE inbox_id = ?").run(inbox)
          .changes
      : this.db.prepare("DELETE FROM events").run().changes;
  }
  addReplay(id, result) {
    this.db
      .prepare(
        "INSERT INTO replays (id, event_id, status, latency_ms, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        randomUUID(),
        id,
        result.status,
        result.latencyMs,
        new Date().toISOString(),
      );
  }
  stats(inbox = "") {
    this.prune();
    return this.db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(signature = 'valid'), 0) AS verified, COALESCE(SUM(signature = 'invalid'), 0) AS invalid, COALESCE(SUM(size), 0) AS bytes FROM events WHERE (? = '' OR inbox_id = ?)",
      )
      .get(inbox, inbox);
  }
  close() {
    this.db.close();
  }
}
