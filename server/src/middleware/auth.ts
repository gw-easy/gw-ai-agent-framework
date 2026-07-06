import { Request, Response, NextFunction } from 'express';
import { validateAPIKey, getUserById } from '../services/auth';

/** 为 request 对象附加鉴权信息 */
export interface AuthedRequest extends Request {
  user?: { id: string; username?: string };
  apiKey?: string;
}

/** 从 Authorization 头或 X-API-Key 头中提取 API Key */
function extractAPIKey(req: Request): string | null {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim() || null;
  }
  const xApiKey = req.headers['x-api-key'];
  if (xApiKey && typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim();
  }
  return null;
}

/**
 * 可选认证中间件：如果请求提供了有效的 API Key，则附加 req.user
 * 如果未提供或无效，则 req.user 保持 undefined（用于需要区分登录/未登录的接口）
 */
export function optionalAuth() {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      const key = extractAPIKey(req);
      if (key) {
        const result = await validateAPIKey(key);
        if (result) {
          req.apiKey = key;
          const user = await getUserById(result.userId);
          if (user) {
            req.user = { id: user.id, username: (user as any).username };
          } else {
            req.user = { id: result.userId };
          }
        }
      }
    } catch (err) {
      console.error('[Auth] optional auth failed:', err);
    }
    next();
  };
}

/**
 * 强制认证中间件：API Key 无效或缺失时返回 401
 */
export function requireAuth() {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const key = extractAPIKey(req);
      if (!key) {
        res.status(401).json({ error: 'API Key required', code: 'MISSING_API_KEY' });
        return;
      }
      const result = await validateAPIKey(key);
      if (!result) {
        res.status(401).json({ error: 'Invalid or revoked API Key', code: 'INVALID_API_KEY' });
        return;
      }
      req.apiKey = key;
      const user = await getUserById(result.userId);
      if (user) {
        req.user = { id: user.id, username: (user as any).username };
      } else {
        req.user = { id: result.userId };
      }
      next();
    } catch (err) {
      console.error('[Auth] require auth failed:', err);
      res.status(500).json({ error: 'Authentication failed' });
    }
  };
}
