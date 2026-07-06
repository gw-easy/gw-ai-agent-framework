import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
}

export interface APIKeyRow {
  id: string;
  user_id: string;
  key_hash: string;
  key_prefix: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  active: number;
}

const DEFAULT_DATA_DIR = path.resolve(__dirname, '../../data/db');

let db: any = null;
let authReady = false;
let initPromise: Promise<void> | null = null;
let initializedForPath: string | null = null;

/** 基于当前进程环境计算出的实际数据库路径 */
function getAuthDBPath(): string {
  const resolvedDataDir =
    process.env.AUTH_DATA_DIR ||
    (process.env.AUTH_DB_PATH ? path.dirname(process.env.AUTH_DB_PATH) : DEFAULT_DATA_DIR);
  return process.env.AUTH_DB_PATH || path.join(resolvedDataDir, 'auth.sqlite');
}

async function initAuthDatabase(): Promise<void> {
  const authDbPath = getAuthDBPath();
  const dataDir = path.dirname(authDbPath);
  fs.mkdirSync(dataDir, { recursive: true });

  try {
    const initSql = await import('sql.js');
    const SQL = await initSql.default();
    db = new SQL.Database();

    if (fs.existsSync(authDbPath)) {
      const fileBuffer = fs.readFileSync(authDbPath);
      db = new SQL.Database(fileBuffer);
    }

    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        key_hash TEXT UNIQUE NOT NULL,
        key_prefix TEXT NOT NULL,
        label TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);

    persist(authDbPath);
    authReady = true;
    initializedForPath = authDbPath;
    console.log('[Auth] SQLite auth DB ready at', authDbPath);
  } catch (err) {
    console.error('[Auth] Failed to init auth DB:', (err as Error).message);
    throw err;
  }
}

function persist(authDbPath?: string): void {
  try {
    if (!db) return;
    const data = db.export();
    const target = authDbPath || getAuthDBPath();
    fs.writeFileSync(target, Buffer.from(data));
  } catch (err) {
    console.error('[Auth] persist failed:', err);
  }
}

/** 基于 Node.js crypto 的密码散列（PBKDF2-SHA256） */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha256').toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [salt, hash] = stored.split(':');
    if (!salt || !hash) return false;
    const computed = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha256').toString('hex');
    return computed === hash;
  } catch {
    return false;
  }
}

/** 生成随机 API Key（前缀 + 32 字节随机串） */
export function generateAPIKey(prefix = 'sk'): { key: string; prefix: string } {
  const keyId = crypto.randomBytes(8).toString('hex');
  const secret = crypto.randomBytes(32).toString('hex');
  return { key: `${prefix}-${keyId}${secret}`, prefix: `${prefix}-${keyId}` };
}

export function hashAPIKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex');
}

export async function ensureInit(): Promise<void> {
  const currentPath = getAuthDBPath();
  if (authReady && initializedForPath === currentPath) return;
  if (initPromise && initializedForPath === currentPath) {
    // 同一个路径的初始化正在进行中
    return initPromise;
  }
  // 路径变化或尚未初始化，需要重新初始化
  if (initPromise) {
    // 放弃旧的初始化进程，启动新的
  }
  initPromise = initAuthDatabase();
  await initPromise;
  initPromise = null;
}

export async function createUser(username: string, password: string): Promise<UserRow> {
  await ensureInit();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const hash = hashPassword(password);
  db.run(
    'INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    [id, username, hash, now]
  );
  persist();
  return { id, username, password_hash: hash, created_at: now };
}

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  await ensureInit();
  const stmt = db.prepare('SELECT id, username, password_hash, created_at FROM users WHERE username = ?');
  stmt.bind([username]);
  let row: UserRow | null = null;
  if (stmt.step()) {
    row = stmt.getAsObject() as UserRow;
  }
  stmt.free();
  return row;
}

export async function getUserById(id: string): Promise<UserRow | null> {
  await ensureInit();
  const stmt = db.prepare('SELECT id, username, created_at FROM users WHERE id = ?');
  stmt.bind([id]);
  let row: UserRow | null = null;
  if (stmt.step()) {
    row = stmt.getAsObject() as UserRow;
  }
  stmt.free();
  return row;
}

export async function createAPIKey(userId: string, label = ''): Promise<{ row: APIKeyRow; key: string }> {
  await ensureInit();
  const { key, prefix } = generateAPIKey();
  const hash = hashAPIKey(key);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO api_keys (id, user_id, key_hash, key_prefix, label, created_at, last_used_at, active)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 1)`,
    [id, userId, hash, prefix, label, now]
  );
  persist();
  return {
    row: { id, user_id: userId, key_hash: hash, key_prefix: prefix, label, created_at: now, last_used_at: null, active: 1 },
    key,
  };
}

export async function validateAPIKey(key: string): Promise<{ userId: string; keyId: string } | null> {
  await ensureInit();
  if (!key) return null;
  const hash = hashAPIKey(key);
  const stmt = db.prepare(
    'SELECT id, user_id FROM api_keys WHERE key_hash = ? AND active = 1'
  );
  stmt.bind([hash]);
  let row: { id: string; user_id: string } | null = null;
  if (stmt.step()) {
    row = stmt.getAsObject() as { id: string; user_id: string };
  }
  stmt.free();
  if (!row) return null;

  // 更新 last_used_at
  db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
  persist();
  return { userId: row.user_id, keyId: row.id };
}

export async function listAPIKeysByUser(userId: string): Promise<APIKeyRow[]> {
  await ensureInit();
  const stmt = db.prepare(
    `SELECT id, user_id, key_hash, key_prefix, label, created_at, last_used_at, active
     FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`
  );
  stmt.bind([userId]);
  const rows: APIKeyRow[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as APIKeyRow);
  }
  stmt.free();
  return rows;
}

export async function revokeAPIKey(keyId: string, userId: string): Promise<void> {
  await ensureInit();
  db.run('UPDATE api_keys SET active = 0 WHERE id = ? AND user_id = ?', [keyId, userId]);
  persist();
}

export async function deleteAPIKey(keyId: string, userId: string): Promise<void> {
  await ensureInit();
  db.run('DELETE FROM api_keys WHERE id = ? AND user_id = ?', [keyId, userId]);
  persist();
}
