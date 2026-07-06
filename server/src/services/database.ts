import fs from 'fs';
import path from 'path';

/**
 * SQLite 数据库服务
 * 优先使用 sql.js（纯 JS 实现，无需原生编译）持久化对话历史
 * 若 sql.js 不可用则降级为 JSON 文件存储
 */

export interface ChatMessageRow {
  id: string;
  spec_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
}

const DATA_DIR = path.resolve(__dirname, '../../data/db');
const DB_PATH = path.join(DATA_DIR, 'chat.sqlite');
const JSON_FALLBACK_PATH = path.join(DATA_DIR, 'chat-history.json');

let db: any = null;
let useFallback = false;
let useSQLite = false;

/** 简易 JSON 文件存储降级实现 */
class JSONFallback {
  private load(): Record<string, ChatMessageRow[]> {
    try {
      if (!fs.existsSync(JSON_FALLBACK_PATH)) return {};
      return JSON.parse(fs.readFileSync(JSON_FALLBACK_PATH, 'utf-8'));
    } catch {
      return {};
    }
  }

  private save(data: Record<string, ChatMessageRow[]>) {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(JSON_FALLBACK_PATH, JSON.stringify(data, null, 2));
    } catch (err) {
      console.error('[DB Fallback] save failed:', err);
    }
  }

  list(specId: string, limit: number): ChatMessageRow[] {
    const store = this.load();
    const list = (store[specId] || []).slice(-limit);
    return list.map((row) => ({ ...row }));
  }

  replaceAll(specId: string, rows: ChatMessageRow[]) {
    const store = this.load();
    store[specId] = rows;
    this.save(store);
  }

  append(specId: string, row: ChatMessageRow) {
    const store = this.load();
    const list = store[specId] || [];
    list.push(row);
    store[specId] = list.slice(-500);
    this.save(store);
  }

  clear(specId: string) {
    const store = this.load();
    delete store[specId];
    this.save(store);
  }
}

function persistSQLite() {
  try {
    if (!useSQLite || !db) return;
    const data = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  } catch (err) {
    console.error('[SQLite] persist failed:', err);
  }
}

async function initDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  try {
    // sql.js 通过 factory 返回 Promise<SQL>
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sqlFactory = require('sql.js');
    const SQL = await sqlFactory();

    let database: any;
    const fileBuffer = fs.existsSync(DB_PATH) ? fs.readFileSync(DB_PATH) : null;
    if (fileBuffer && fileBuffer.length > 0) {
      database = new SQL.Database(fileBuffer);
    } else {
      database = new SQL.Database();
    }

    database.run(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        spec_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
        content TEXT NOT NULL,
        timestamp TEXT NOT NULL
      )
    `);
    database.run(`CREATE INDEX IF NOT EXISTS idx_chat_messages_spec_id ON chat_messages(spec_id, timestamp)`);

    db = database;
    useSQLite = true;
    useFallback = false;

    // 统计现有记录
    const countStmt = db.prepare('SELECT COUNT(*) as c FROM chat_messages');
    countStmt.step();
    const count = countStmt.getAsObject()?.c ?? 0;
    countStmt.free();
    console.log(`[DB] SQLite initialized (sql.js) at ${DB_PATH}, existing rows: ${count}`);
  } catch (err) {
    console.warn('[DB] SQLite (sql.js) not available:', (err as Error).message);
    console.warn('[DB] Falling back to JSON file storage at', JSON_FALLBACK_PATH);
    db = new JSONFallback();
    useSQLite = false;
    useFallback = true;
  }
}

// 异步初始化（不阻塞启动，API 内同步判断 useSQLite/useFallback）
let initPromise: Promise<void> = initDatabase();

/** 供外部显式等待初始化完成 */
export function waitForInit(): Promise<void> {
  return initPromise;
}

/** 获取指定 spec 的聊天历史（按时间升序，取最近 limit 条） */
export function listMessagesBySpec(specId: string, limit = 200): ChatMessageRow[] {
  try {
    if (useFallback) return (db as JSONFallback).list(specId, limit);
    if (!useSQLite || !db) return [];

    const stmt = db.prepare(
      `SELECT id, spec_id, role, content, timestamp FROM chat_messages
       WHERE spec_id = ? ORDER BY timestamp ASC LIMIT ?`
    );
    stmt.bind([specId, limit]);
    const rows: ChatMessageRow[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as ChatMessageRow);
    }
    stmt.free();
    return rows;
  } catch (err) {
    console.error('[DB] listMessagesBySpec failed:', err);
    return [];
  }
}

/** 全量替换某个 spec 的聊天历史（事务性写入） */
export function replaceMessagesBySpec(specId: string, messages: ChatMessage[]): void {
  try {
    const rows: ChatMessageRow[] = messages.map((m) => ({
      id: m.id,
      spec_id: specId,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
    }));

    if (useFallback) {
      (db as JSONFallback).replaceAll(specId, rows);
      return;
    }
    if (!useSQLite || !db) return;

    db.run('BEGIN TRANSACTION');
    try {
      db.run('DELETE FROM chat_messages WHERE spec_id = ?', [specId]);
      if (rows.length > 0) {
        const insert = db.prepare(
          `INSERT INTO chat_messages (id, spec_id, role, content, timestamp)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const row of rows) {
          insert.run([row.id, row.spec_id, row.role, row.content, row.timestamp]);
        }
        insert.free();
      }
      db.run('COMMIT');
      persistSQLite();
    } catch (err) {
      try { db.run('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  } catch (err) {
    console.error('[DB] replaceMessagesBySpec failed:', err);
  }
}

/** 追加单条消息到指定 spec 的历史中，并裁剪上限 */
export function appendMessage(specId: string, message: ChatMessage): void {
  try {
    const row: ChatMessageRow = {
      id: message.id,
      spec_id: specId,
      role: message.role,
      content: message.content,
      timestamp: message.timestamp,
    };

    if (useFallback) {
      (db as JSONFallback).append(specId, row);
      return;
    }
    if (!useSQLite || !db) return;

    const insert = db.prepare(
      `INSERT INTO chat_messages (id, spec_id, role, content, timestamp)
       VALUES (?, ?, ?, ?, ?)`
    );
    insert.run([row.id, row.spec_id, row.role, row.content, row.timestamp]);
    insert.free();

    // 裁剪超过 500 条的旧记录
    const prune = db.prepare(
      `SELECT id FROM chat_messages WHERE spec_id = ? ORDER BY timestamp ASC`
    );
    prune.bind([specId]);
    const all: Array<{ id: string }> = [];
    while (prune.step()) {
      all.push(prune.getAsObject() as { id: string });
    }
    prune.free();
    if (Array.isArray(all) && all.length > 500) {
      const toRemove = all.slice(0, all.length - 500).map((r) => r.id);
      for (const id of toRemove) {
        db.run('DELETE FROM chat_messages WHERE id = ?', [id]);
      }
    }

    persistSQLite();
  } catch (err) {
    console.error('[DB] appendMessage failed:', err);
  }
}

/** 清空某个 spec 的全部聊天历史 */
export function clearMessagesBySpec(specId: string): void {
  try {
    if (useFallback) {
      (db as JSONFallback).clear(specId);
      return;
    }
    if (useSQLite && db) {
      db.run('DELETE FROM chat_messages WHERE spec_id = ?', [specId]);
      persistSQLite();
    }
  } catch (err) {
    console.error('[DB] clearMessagesBySpec failed:', err);
  }
}

/** 存储状态（sqlite / json-fallback） */
export function getStorageType(): 'sqlite' | 'json-fallback' {
  return useSQLite ? 'sqlite' : 'json-fallback';
}
