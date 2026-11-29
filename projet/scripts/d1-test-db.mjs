// Base D1 simulée avec node:sqlite, migrations réelles appliquées dans l'ordre.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function createTestDb() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../drizzle/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const DB = { prepare(sql) {
    const statement = db.prepare(sql);
    return { bind(...args) { return {
      first: async () => statement.get(...args) ?? null,
      all: async () => ({ results: statement.all(...args) }),
      run: async () => statement.run(...args),
    }; } };
  } };
  return { db, DB };
}

// Compte famille vérifié et connecté (cookie mnz_famille), pour envoyer une demande depuis une fiche.
import { createHash, randomUUID } from 'node:crypto';
export function familyCookie(db, email, name = 'Famille test') {
  const address = String(email).trim().toLowerCase();
  const now = new Date().toISOString();
  let account = db.prepare('SELECT id FROM family_accounts WHERE email = ?').get(address);
  if (!account) {
    account = { id: randomUUID() };
    db.prepare("INSERT INTO family_accounts (id, email, name, password_hash, verified_at, created_at, updated_at) VALUES (?, ?, ?, 'test', ?, ?, ?)").run(account.id, address, name, now, now, now);
  }
  const token = 'test' + randomUUID().replace(/-/g, '');
  db.prepare('INSERT INTO family_sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(createHash('sha256').update(token).digest('hex'), account.id, now, new Date(Date.now() + 864e5 * 30).toISOString());
  return 'mnz_famille=' + token;
}
