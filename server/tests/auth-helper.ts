import { createIsolatedDBPath, applyDBPath, createEmptyAuthDB, resetDBPath } from './test-setup';
import { __resetForTests } from '../src/services/auth';

/**
 * 为单个测试文件初始化一个隔离的 auth 数据库：
 * - 每个测试文件使用独立目录
 * - 每个测试用例都会重置模块状态，避免残留
 */
export async function setupIsolatedAuthDB(): Promise<string> {
  const dbPath = createIsolatedDBPath();
  await createEmptyAuthDB(dbPath);
  applyDBPath(dbPath);
  __resetForTests();
  return dbPath;
}

export function teardownIsolatedAuthDB(): void {
  __resetForTests();
  resetDBPath();
}
