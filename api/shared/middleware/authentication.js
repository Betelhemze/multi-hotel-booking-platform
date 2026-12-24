import jwt from 'jsonwebtoken';
import { pool } from '../database/pool.js';

export function createToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET must be set');
  return jwt.sign({ sub: String(user.id), role: user.role, name: user.name }, secret, { expiresIn: '12h' });
}

export function authenticate(req, res, next) {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
  pool.query('SELECT name,role,is_active FROM users WHERE id=$1', [claims.sub]).then(({ rows }) => {
    if (!rows[0]) return res.status(401).json({ error: 'Account no longer exists' });
    if (!rows[0].is_active) return res.status(401).json({ error: 'This account has been deactivated' });
    req.user = { ...claims, name: rows[0].name, role: rows[0].role };
    next();
  }).catch(next);
}

export function allow(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission to do this' });
    next();
  };
}
