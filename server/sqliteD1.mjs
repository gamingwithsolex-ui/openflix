import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Lightweight Cloudflare D1-compatible adapter over Node's built-in node:sqlite.
 * Allows local development and unit/integration tests to execute real SQL and
 * D1 migrations identically to Cloudflare D1 without external dependencies.
 */
class LocalD1Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new LocalD1Statement(this.db, this.sql, params);
  }

  _normalizeParams() {
    return this.params.map((value) => {
      if (value === undefined) return null;
      if (typeof value === 'boolean') return value ? 1 : 0;
      return value;
    });
  }

  async first(columnName) {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this._normalizeParams());
    if (!row) return null;
    if (columnName) return row[columnName] ?? null;
    return { ...row };
  }

  async all() {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this._normalizeParams());
    return {
      results: rows.map((row) => ({ ...row })),
      success: true,
      meta: { changes: 0, last_row_id: 0 },
    };
  }

  async run() {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this._normalizeParams());
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info?.changes || 0),
        last_row_id: Number(info?.lastInsertRowid || 0),
      },
    };
  }
}

export class LocalD1Database {
  constructor(dbPath = ':memory:') {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
  }

  prepare(sql) {
    return new LocalD1Statement(this.db, sql);
  }

  async batch(statements) {
    const results = [];
    this.db.exec('BEGIN');
    try {
      for (const stmt of statements) {
        const trimmed = stmt.sql.trim().toUpperCase();
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
          results.push(await stmt.all());
        } else {
          results.push(await stmt.run());
        }
      }
      this.db.exec('COMMIT');
      return results;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async exec(sql) {
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }

  applyMigrations(migrationsDir) {
    if (!fs.existsSync(migrationsDir)) return [];
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS _cinova_migrations (
        name TEXT PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);

    const appliedRows = this.db.prepare('SELECT name FROM _cinova_migrations').all();
    const applied = new Set(appliedRows.map((r) => r.name));
    const files = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort();

    const executed = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      this.db.exec('BEGIN');
      try {
        this.db.exec(sql);
        this.db
          .prepare('INSERT INTO _cinova_migrations (name, applied_at) VALUES (?, ?)')
          .run(file, Date.now());
        this.db.exec('COMMIT');
        executed.push(file);
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
    return executed;
  }

  close() {
    this.db.close();
  }
}

export function createLocalD1Database(dbPath, migrationsDir) {
  const db = new LocalD1Database(dbPath);
  if (migrationsDir) {
    db.applyMigrations(migrationsDir);
  }
  return db;
}
