import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import authRouter from '../src/api/auth';
import { resetTestAuthDB, cleanupTestDBs } from './test-setup';
import { ensureInit } from '../src/services/auth';

let agent: request.SuperTest<request.Test>;

beforeEach(async () => {
  await resetTestAuthDB();
  await ensureInit();
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  agent = request(app);
});

afterEach(() => {
  cleanupTestDBs();
});

describe('auth API - register', () => {
  it('POST /api/auth/register 应返回用户信息和默认 API Key', async () => {
    const res = await agent
      .post('/api/auth/register')
      .send({ username: 'newuser', password: 'secret123' });
    expect(res.statusCode).toBe(201);
    expect(res.body.user).toBeDefined();
    expect(res.body.user.username).toBe('newuser');
    expect(res.body.user.id).toBeTruthy();
    expect(res.body.apiKey).toBeDefined();
    expect(res.body.apiKey.key.startsWith('sk-')).toBe(true);
    expect(res.body.apiKey.prefix.startsWith('sk-')).toBe(true);
  });

  it('缺少 username/password 应返回 400', async () => {
    const res = await agent.post('/api/auth/register').send({});
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/required/);
  });

  it('短于 3 位的用户名应返回 400', async () => {
    const res = await agent
      .post('/api/auth/register')
      .send({ username: 'ab', password: 'secret123' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/3-64/);
  });

  it('短于 6 位的密码应返回 400', async () => {
    const res = await agent.post('/api/auth/register').send({ username: 'anyone', password: '123' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/6-256/);
  });

  it('重复用户名应返回 409', async () => {
    await agent.post('/api/auth/register').send({ username: 'dupe', password: 'secret123' });
    const res = await agent
      .post('/api/auth/register')
      .send({ username: 'dupe', password: 'other123' });
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toMatch(/already exists/);
  });
});

describe('auth API - login', () => {
  it('POST /api/auth/login 应返回用户信息和新的 API Key', async () => {
    await agent
      .post('/api/auth/register')
      .send({ username: 'logintest', password: 'pwd1234' });
    const res = await agent
      .post('/api/auth/login')
      .send({ username: 'logintest', password: 'pwd1234' });
    expect(res.statusCode).toBe(200);
    expect(res.body.user.username).toBe('logintest');
    expect(res.body.apiKey.key.startsWith('sk-')).toBe(true);
  });

  it('错误密码应返回 401', async () => {
    await agent
      .post('/api/auth/register')
      .send({ username: 'wrongpass', password: 'pwd1234' });
    const res = await agent
      .post('/api/auth/login')
      .send({ username: 'wrongpass', password: 'wrong' });
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('不存在的用户应返回 401', async () => {
    const res = await agent
      .post('/api/auth/login')
      .send({ username: 'ghostuser', password: 'pwd' });
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('缺少 username/password 应返回 400', async () => {
    const res = await agent.post('/api/auth/login').send({});
    expect(res.statusCode).toBe(400);
  });
});

describe('auth API - protected endpoints (me, keys)', () => {
  let apiKey: string;

  beforeEach(async () => {
    const res = await agent
      .post('/api/auth/register')
      .send({ username: 'protected_user_' + Math.random().toString(36).slice(2, 10), password: 'secret123' });
    apiKey = res.body.apiKey.key;
  });

  it('GET /api/auth/me 带有效 key 应返回用户', async () => {
    const res = await agent
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${apiKey}`);
    expect(res.statusCode).toBe(200);
    expect(res.body.user.username).toMatch(/^protected_user_/);
  });

  it('GET /api/auth/me 不带 key 应返回 401', async () => {
    const res = await agent.get('/api/auth/me');
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('MISSING_API_KEY');
  });

  it('GET /api/auth/me 带无效 key 应返回 401', async () => {
    const res = await agent
      .get('/api/auth/me')
      .set('Authorization', 'Bearer sk-fake-key-that-does-not-exist');
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('INVALID_API_KEY');
  });

  it('GET /api/auth/keys 应列出当前用户的所有 key（不含明文）', async () => {
    const res = await agent
      .get('/api/auth/keys')
      .set('Authorization', `Bearer ${apiKey}`);
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.body.keys)).toBe(true);
    expect(res.body.keys.length).toBeGreaterThanOrEqual(1);
    for (const k of res.body.keys) {
      expect(k.key).toBeUndefined();
      expect(k.prefix.startsWith('sk-')).toBe(true);
    }
  });

  it('POST /api/auth/keys 应创建新 key 并返回明文（仅一次）', async () => {
    const res = await agent
      .post('/api/auth/keys')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ label: 'new-key' });
    expect(res.statusCode).toBe(201);
    expect(res.body.key.key.startsWith('sk-')).toBe(true);
    expect(res.body.key.label).toBe('new-key');

    const listRes = await agent
      .get('/api/auth/keys')
      .set('Authorization', `Bearer ${apiKey}`);
    expect(listRes.body.keys.some((k: any) => k.prefix === res.body.key.prefix)).toBe(true);
  });

  it('POST /api/auth/keys/:id/revoke 应撤销 key', async () => {
    const created = await agent
      .post('/api/auth/keys')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ label: 'to-revoke' });
    const newKey = created.body.key.key;

    const revoke = await agent
      .post(`/api/auth/keys/${created.body.key.id}/revoke`)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(revoke.statusCode).toBe(200);

    const res = await agent
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newKey}`);
    expect(res.statusCode).toBe(401);
  });

  it('DELETE /api/auth/keys/:id 应删除 key', async () => {
    const created = await agent
      .post('/api/auth/keys')
      .set('Authorization', `Bearer ${apiKey}`)
      .send({ label: 'to-delete' });
    const del = await agent
      .delete(`/api/auth/keys/${created.body.key.id}`)
      .set('Authorization', `Bearer ${apiKey}`);
    expect(del.statusCode).toBe(200);

    const listRes = await agent
      .get('/api/auth/keys')
      .set('Authorization', `Bearer ${apiKey}`);
    expect(listRes.body.keys.find((k: any) => k.id === created.body.key.id)).toBeUndefined();
  });
});
