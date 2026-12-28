/** Thin layer over Node's built-in SQLite: single-column reads and transactions, with no native module to compile. */
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

type Param = SQLInputValue | undefined;
class Statement {
  private s: StatementSync;
  private single: boolean;
  constructor(s: StatementSync, single = false) { this.s = s; this.single = single; }
  /** Return the first column instead of a row object. */
  pluck() { return new Statement(this.s, true); }
  private out(r: Record<string, unknown> | undefined): unknown { return r && (this.single ? Object.values(r)[0] : { ...r }); }
  get(...p: Param[]): unknown { return this.out(this.s.get(...(p as SQLInputValue[])) as Record<string, unknown> | undefined); }
  all(...p: Param[]): unknown[] { return this.s.all(...(p as SQLInputValue[])).map((r) => this.out(r as Record<string, unknown>)); }
  run(...p: Param[]) { return this.s.run(...(p as SQLInputValue[])); }
}
export class Database {
  private db: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;
  constructor(file: string, readOnly = false) { this.db = new DatabaseSync(file, { readOnly }); this.exec(readOnly ? 'PRAGMA busy_timeout = 4000' : 'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 4000'); }
  exec(sql: string) { this.db.exec(sql); }
  prepare(sql: string) { let s = this.cache.get(sql); if (!s) this.cache.set(sql, (s = this.db.prepare(sql))); return new Statement(s); }
  transaction<T>(fn: () => T): () => T {
    return () => {
      if (this.depth) return fn();
      this.depth++; this.exec('BEGIN IMMEDIATE');
      try { const r = fn(); this.exec('COMMIT'); return r; } catch (e) { this.exec('ROLLBACK'); throw e; } finally { this.depth--; }
    };
  }
  close() { this.db.close(); }
}
