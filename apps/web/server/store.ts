import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { type Account, type Admin, day, type Release } from '../contract.ts';

export const dataDir = resolve(process.env.WORKBOT_DATA || '.local/data');
export const token = () => randomBytes(32).toString('base64url');
export const digest = (raw: string) => createHash('sha256').update(raw).digest('hex');
export class RequestError extends Error {
  status: number;
  constructor(code: string, status = 400) {
    super(code);
    this.status = status;
  }
}
export class Store {
  db: DatabaseSync;
  files: string;
  constructor(dir: string) {
    this.files = join(dir, 'packages');
    mkdirSync(this.files, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dir, 'workbot.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL,
        credits INTEGER DEFAULT 0 CHECK (credits >= 0), admin INTEGER DEFAULT 0,
        trial INTEGER DEFAULT 0, until INTEGER DEFAULT 0, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        hash TEXT PRIMARY KEY, owner INTEGER REFERENCES users(id), expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users(id), delta INTEGER, reason TEXT, created INTEGER
      );
      CREATE TABLE IF NOT EXISTS drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner INTEGER REFERENCES users(id), text TEXT, created INTEGER
      );
      CREATE INDEX IF NOT EXISTS drafts_by_user ON drafts(owner,id);
      CREATE INDEX IF NOT EXISTS ledger_by_user ON ledger(owner,id);
      CREATE TABLE IF NOT EXISTS codes (
        hash TEXT PRIMARY KEY, credits INTEGER, days INTEGER, issuer INTEGER REFERENCES users(id),
        redeemed INTEGER REFERENCES users(id), created INTEGER
      );
      CREATE TABLE IF NOT EXISTS releases (
        id INTEGER PRIMARY KEY, version TEXT, platform TEXT, size INTEGER, sha TEXT, zh TEXT, en TEXT,
        created INTEGER, visible INTEGER DEFAULT 1, UNIQUE (version, platform)
      );
    `);
  }
  atomic<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  owner(key: string) {
    return this.db
      .prepare('SELECT owner FROM sessions WHERE hash=? AND expires>?')
      .get(digest(key), Date.now())?.owner as number | undefined;
  }
  session(id: number, old: string) {
    const key = token();
    this.db.prepare('DELETE FROM sessions WHERE hash=? OR expires<=?').run(digest(old), Date.now());
    this.db
      .prepare('INSERT INTO sessions VALUES (?,?,?)')
      .run(digest(key), id, Date.now() + 7 * day);
    return key;
  }
  account(id: number): Account {
    const row = this.db
      .prepare('SELECT id,name,email,credits,admin,trial,until,created FROM users WHERE id=?')
      .get(id);
    const ledger = this.db
      .prepare(
        'SELECT id,reason,delta,created FROM ledger WHERE owner=? ORDER BY id DESC LIMIT 100',
      )
      .all(id);
    const drafts = this.db
      .prepare('SELECT id,text,created FROM drafts WHERE owner=? ORDER BY id DESC')
      .all(id);
    return { ...row, ledger, drafts } as unknown as Account;
  }
  adjust(id: number, amount: number, reason: string, days = 0) {
    const ok = this.db
      .prepare('UPDATE users SET credits=credits+? WHERE id=? AND credits+?>=0')
      .run(amount, id, amount);
    if (!ok.changes) throw new RequestError('insufficient');
    if (days)
      this.db
        .prepare('UPDATE users SET until=max(until,?)+? WHERE id=?')
        .run(Date.now(), days * day, id);
    this.db
      .prepare('INSERT INTO ledger(owner,delta,reason,created) VALUES(?,?,?,?)')
      .run(id, amount, reason, Date.now());
  }
  issue(credits: number, days: number, issuer: number | null) {
    if (
      ![credits, days].every(Number.isSafeInteger) ||
      credits < 1 ||
      credits > 100000 ||
      days < 0 ||
      days > 365
    )
      throw new RequestError('invalid');
    const code = 'WB-' + randomBytes(16).toString('hex').toUpperCase();
    this.db
      .prepare('INSERT INTO codes(hash,credits,days,issuer,created) VALUES(?,?,?,?,?)')
      .run(digest(code), credits, days, issuer, Date.now());
    return code;
  }
  releases(all = false) {
    const rows = this.db
      .prepare('SELECT * FROM releases WHERE visible=1 OR ? ORDER BY id DESC')
      .all(Number(all)) as unknown as Release[];
    return rows.filter(item => existsSync(join(this.files, item.sha)));
  }
  admin(): Admin {
    const users = this.db
      .prepare('SELECT id,name,email,credits,until FROM users ORDER BY id DESC LIMIT 200')
      .all();
    return {
      users,
      releases: this.releases(true),
      unused: this.db.prepare('SELECT count(*) AS n FROM codes WHERE redeemed IS NULL').get()?.n,
    } as unknown as Admin;
  }
}
