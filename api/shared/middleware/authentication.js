import jwt from 'jsonwebtoken';
import { pool } from '../database/pool.js';

export function createToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set');
  return jwt.sign({ sub: String(user.id), role: user.role, name: user.name }, secret, { expiresIn: '12h' });
}

export function createAuthenticationMiddleware({
  query = (...args) => pool.query(...args),
  verifyToken = (token, secret) => jwt.verify(token, secret)
} = {}) {
  return (req, res, next) => {
    const authorization = req.get('authorization');
    if (!authorization) return res.status(401).json({ error: 'Authentication required' });
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (!match) return res.status(401).json({ error: 'Invalid or expired session' });

    let claims;
    try {
      claims = verifyToken(match[1], process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
    return query('SELECT name,role,is_active FROM users WHERE id=$1', [claims.sub]).then(({ rows }) => {
      if (!rows[0]) return res.status(401).json({ error: 'Account no longer exists' });
      if (!rows[0].is_active) return res.status(401).json({ error: 'This account has been deactivated' });
      req.user = { ...claims, name: rows[0].name, role: rows[0].role };
      next();
    }).catch(next);
  };
}

export const authenticate = createAuthenticationMiddleware();

export function allow(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission to do this' });
    next();
  };
}
