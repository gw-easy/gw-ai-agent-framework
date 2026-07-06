import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  hashPassword,
  verifyPassword,
  generateAPIKey,
  hashAPIKey,
  createUser,
  findUserByUsername,
  getUserById,
  createAPIKey,
  validateAPIKey,
  listAPIKeysByUser,
  revokeAPIKey,
  deleteAPIKey,
  ensureInit,
} from '../src/services/auth';
import { resetTestAuthDB, cleanupTestDBs } from './test-setup';

beforeEach(async () => {
  await resetTestAuthDB();
  await ensureInit();
});

afterEach(() => {
  cleanupTestDBs();
});

describe('auth service - password hashing', () => {
  it('hashPassword 应当生成 salt:hash 格式', () => {
    const hash = hashPassword('mypassword');
    expect(typeof hash).toBe('string');
    expect(hash.includes(':')).toBe(true);
    const parts = hash.split(':');
    expect(parts.length).toBe(2);
    expect(parts[0].length).toBeGreaterThan(0);
    expect(parts[1].length).toBeGreaterThan(0);
  });

  it('verifyPassword 应正确匹配密码', () => {
    const pwd = 'correct horse battery staple';
    const hashed = hashPassword(pwd);
    expect(verifyPassword(pwd, hashed)).toBe(true);
  });

  it('verifyPassword 应拒绝错误密码', () => {
    const hashed = hashPassword('realpassword');
    expect(verifyPassword('wrongpassword', hashed)).toBe(false);
  });

  it('verifyPassword 应拒绝损坏的 hash 字符串', () => {
    expect(verifyPassword('any', 'notavalidhash')).toBe(false);
  });

  it('两次 hashPassword 调用应产生不同的 salt/hash', () => {
    const a = hashPassword('samepassword');
    const b = hashPassword('samepassword');
    expect(a).not.toBe(b);
    expect(verifyPassword('samepassword', a)).toBe(true);
    expect(verifyPassword('samepassword', b)).toBe(true);
  });
});

describe('auth service - API Key generation', () => {
  it('generateAPIKey 应返回带 sk- 前缀的 key 和对应 prefix', () => {
    const { key, prefix } = generateAPIKey();
    expect(key.startsWith('sk-')).toBe(true);
    expect(prefix.startsWith('sk-')).toBe(true);
    expect(key.startsWith(prefix)).toBe(true);
    expect(key.length).toBeGreaterThan(20);
  });

  it('generateAPIKey 应支持自定义前缀', () => {
    const { key, prefix } = generateAPIKey('pk');
    expect(key.startsWith('pk-')).toBe(true);
    expect(prefix.startsWith('pk-')).toBe(true);
  });

  it('hashAPIKey 应对相同输入返回相同输出，不同输入返回不同输出', () => {
    expect(hashAPIKey('abc')).toBe(hashAPIKey('abc'));
    expect(hashAPIKey('abc')).not.toBe(hashAPIKey('abcd'));
  });

  it('不同 generateAPIKey 调用应产生互不相同的 key', () => {
    const keys = new Set<string>();
    for (let i = 0; i < 20; i++) {
      keys.add(generateAPIKey().key);
    }
    expect(keys.size).toBe(20);
  });
});

describe('auth service - user & key CRUD', () => {
  // 每个用例独立使用唯一的用户名，避免残留数据
  const uniq = () => 'user_' + Math.random().toString(36).slice(2, 10);

  it('createUser + findUserByUsername 应能正确读写用户', async () => {
    const username = uniq();
    const user = await createUser(username, 'pwd123');
    expect(user.id).toBeTruthy();
    expect(user.username).toBe(username);

    const found = await findUserByUsername(username);
    expect(found).not.toBeNull();
    expect(found!.id).toBe(user.id);
    expect(found!.username).toBe(username);
    expect(verifyPassword('pwd123', found!.password_hash)).toBe(true);
  });

  it('findUserByUsername 应返回 null 当用户不存在', async () => {
    const found = await findUserByUsername('nonexistent_' + uniq());
    expect(found).toBeNull();
  });

  it('getUserById 应返回用户', async () => {
    const username = uniq();
    const created = await createUser(username, 'secret42');
    const user = await getUserById(created.id);
    expect(user).not.toBeNull();
    expect(user!.id).toBe(created.id);
    expect(user!.username).toBe(username);
  });

  it('同一用户名应不能被重复创建', async () => {
    const username = uniq();
    await createUser(username, 'pwd1');
    await expect(createUser(username, 'pwd2')).rejects.toThrow();
  });

  it('createAPIKey + validateAPIKey 应能验证 key', async () => {
    const user = await createUser(uniq(), 'pwd');
    const { row, key } = await createAPIKey(user.id, 'my key');
    expect(row.key_prefix.startsWith('sk-')).toBe(true);
    expect(row.label).toBe('my key');

    const result = await validateAPIKey(key);
    expect(result).not.toBeNull();
    expect(result!.userId).toBe(user.id);
    expect(result!.keyId).toBe(row.id);
  });

  it('validateAPIKey 应对无效 key 返回 null', async () => {
    const result = await validateAPIKey('sk-invalid-key-that-never-existed');
    expect(result).toBeNull();
  });

  it('listAPIKeysByUser 应列出所有 key', async () => {
    const user = await createUser(uniq(), 'pwd');
    await createAPIKey(user.id, 'k1');
    await createAPIKey(user.id, 'k2');
    await createAPIKey(user.id, 'k3');
    const keys = await listAPIKeysByUser(user.id);
    expect(keys.length).toBe(3);
    expect(keys.map((k) => k.label).sort()).toEqual(['k1', 'k2', 'k3']);
  });

  it('revokeAPIKey 后 validateAPIKey 应返回 null', async () => {
    const user = await createUser(uniq(), 'pwd');
    const { row, key } = await createAPIKey(user.id, 'will-be-revoked');
    const before = await validateAPIKey(key);
    expect(before).not.toBeNull();

    await revokeAPIKey(row.id, user.id);

    const after = await validateAPIKey(key);
    expect(after).toBeNull();

    const listed = await listAPIKeysByUser(user.id);
    const revoked = listed.find((k) => k.id === row.id);
    expect(revoked).toBeDefined();
    expect(revoked!.active).toBe(0);
  });

  it('deleteAPIKey 应彻底删除 key', async () => {
    const user = await createUser(uniq(), 'pwd');
    const { row } = await createAPIKey(user.id, 'will-be-deleted');
    await deleteAPIKey(row.id, user.id);
    const listed = await listAPIKeysByUser(user.id);
    expect(listed.find((k) => k.id === row.id)).toBeUndefined();
  });

  it('每个 key 只有创建者能撤销/删除（权限隔离）', async () => {
    const userA = await createUser(uniq(), 'pwd');
    const userB = await createUser(uniq(), 'pwd');
    const { row } = await createAPIKey(userA.id, "A's key");

    await revokeAPIKey(row.id, userB.id);
    const stillExists = await listAPIKeysByUser(userA.id);
    expect(stillExists.find((k) => k.id === row.id)?.active).toBe(1);

    await deleteAPIKey(row.id, userB.id);
    const exists = await listAPIKeysByUser(userA.id);
    expect(exists.find((k) => k.id === row.id)).toBeDefined();
  });
});
