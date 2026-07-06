import { Router, Request, Response } from 'express';
import {
  createUser,
  findUserByUsername,
  verifyPassword,
  createAPIKey,
  listAPIKeysByUser,
  revokeAPIKey,
  deleteAPIKey,
  ensureInit,
  getUserById,
} from '../services/auth';
import { requireAuth, AuthedRequest } from '../middleware/auth';

const router = Router();

/**
 * POST /api/auth/register
 * 注册新用户（同时自动生成并返回首个 API Key）
 * body: { username, password }
 */
router.post('/register', async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ error: 'username and password are required' });
      return;
    }
    const uname = String(username).trim();
    if (uname.length < 3 || uname.length > 64) {
      res.status(400).json({ error: 'username must be 3-64 characters' });
      return;
    }
    const pwd = String(password);
    if (pwd.length < 6 || pwd.length > 256) {
      res.status(400).json({ error: 'password must be 6-256 characters' });
      return;
    }

    await ensureInit();
    const existing = await findUserByUsername(uname);
    if (existing) {
      res.status(409).json({ error: 'Username already exists' });
      return;
    }

    const user = await createUser(uname, pwd);
    const created = await createAPIKey(user.id, 'Default Key');

    res.status(201).json({
      user: { id: user.id, username: user.username, created_at: user.created_at },
      apiKey: {
        key: created.key,
        prefix: created.row.key_prefix,
        label: created.row.label,
        created_at: created.row.created_at,
      },
    });
  } catch (err) {
    console.error('[auth/register] Error:', err);
    res.status(500).json({ error: 'Failed to register user' });
  }
});

/**
 * POST /api/auth/login
 * 用户名密码登录，返回一个新的 API Key
 * body: { username, password }
 */
router.post('/login', async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.status(400).json({ error: 'username and password are required' });
      return;
    }

    await ensureInit();
    const user = await findUserByUsername(String(username).trim());
    if (!user || !verifyPassword(String(password), user.password_hash)) {
      res.status(401).json({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
      return;
    }

    const created = await createAPIKey(user.id, 'Login Key');

    res.json({
      user: { id: user.id, username: user.username, created_at: user.created_at },
      apiKey: {
        key: created.key,
        prefix: created.row.key_prefix,
        label: created.row.label,
        created_at: created.row.created_at,
      },
    });
  } catch (err) {
    console.error('[auth/login] Error:', err);
    res.status(500).json({ error: 'Failed to login' });
  }
});

/**
 * GET /api/auth/me
 * 校验当前 API Key，返回当前用户信息（需登录）
 */
router.get('/me', requireAuth(), async (req: AuthedRequest, res: Response) => {
  try {
    const user = await getUserById(req.user!.id);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ user: { id: user.id, username: (user as any).username, created_at: user.created_at } });
  } catch (err) {
    console.error('[auth/me] Error:', err);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

/**
 * GET /api/auth/keys
 * 获取当前用户的所有 API Key 列表（不含明文 key）
 */
router.get('/keys', requireAuth(), async (req: AuthedRequest, res: Response) => {
  try {
    const rows = await listAPIKeysByUser(req.user!.id);
    res.json({
      keys: rows.map((r) => ({
        id: r.id,
        prefix: r.key_prefix,
        label: r.label,
        created_at: r.created_at,
        last_used_at: r.last_used_at,
        active: !!r.active,
      })),
    });
  } catch (err) {
    console.error('[auth/keys GET] Error:', err);
    res.status(500).json({ error: 'Failed to list API keys' });
  }
});

/**
 * POST /api/auth/keys
 * 为当前用户创建新的 API Key
 * body: { label?: string }
 */
router.post('/keys', requireAuth(), async (req: AuthedRequest, res: Response) => {
  try {
    const label = String(req.body?.label || 'New Key').trim();
    const created = await createAPIKey(req.user!.id, label);
    res.status(201).json({
      key: {
        id: created.row.id,
        key: created.key,
        prefix: created.row.key_prefix,
        label: created.row.label,
        created_at: created.row.created_at,
      },
    });
  } catch (err) {
    console.error('[auth/keys POST] Error:', err);
    res.status(500).json({ error: 'Failed to create API key' });
  }
});

/**
 * POST /api/auth/keys/:id/revoke
 * 撤销某个 API Key（软删除，active=0）
 */
router.post('/keys/:id/revoke', requireAuth(), async (req: AuthedRequest, res: Response) => {
  try {
    await revokeAPIKey(req.params.id, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('[auth/keys/:id/revoke] Error:', err);
    res.status(500).json({ error: 'Failed to revoke API key' });
  }
});

/**
 * DELETE /api/auth/keys/:id
 * 永久删除某个 API Key
 */
router.delete('/keys/:id', requireAuth(), async (req: AuthedRequest, res: Response) => {
  try {
    await deleteAPIKey(req.params.id, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('[auth/keys/:id DELETE] Error:', err);
    res.status(500).json({ error: 'Failed to delete API key' });
  }
});

export default router;
