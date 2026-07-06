import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';

const _originalEnvPath = process.env.AUTH_DB_PATH;
const _cleanupPaths: string[] = [];

/**
 * 为每个测试运行生成隔离的数据库目录，避免并发用例互相干扰
 */
export function createIsolatedDBPath(): string {
  const unique = randomBytes(6).toString('hex');
  const dir = path.resolve(__dirname, `../data/test-${unique}`);
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, 'auth.sqlite');
  _cleanupPaths.push(dir);
  return dbPath;
}

export function applyDBPath(dbPath: string): void {
  process.env.AUTH_DB_PATH = dbPath;
}

export function resetDBPath(): void {
  if (_originalEnvPath === undefined) {
    delete process.env.AUTH_DB_PATH;
  } else {
    process.env.AUTH_DB_PATH = _originalEnvPath;
  }
}

export function cleanupTestDBs(): void {
  for (const dir of _cleanupPaths) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  _cleanupPaths.length = 0;
}

/** 为 auth 服务创建一份空白数据库文件（包含 schema） */
export async function createEmptyAuthDB(dbPath: string): Promise<void> {
  const { default: initSqlJs } = await import('sql.js');
  const SQL = await initSqlJs();
  const freshDB = new SQL.Database();
  freshDB.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  freshDB.run(`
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
  const data = freshDB.export();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, Buffer.from(data));
  freshDB.close();
}

/**
 * 完全重置并初始化测试使用的 auth 数据库
 * 返回隔离的数据库文件路径
 */
export async function resetTestAuthDB(): Promise<string> {
  const dbPath = createIsolatedDBPath();
  await createEmptyAuthDB(dbPath);
  applyDBPath(dbPath);
  return dbPath;
}
