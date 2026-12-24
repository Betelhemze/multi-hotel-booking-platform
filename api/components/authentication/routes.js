import express from 'express';
import { repository } from './repository.js';
import { allow, authenticate, createToken } from '../../shared/middleware/authentication.js';
import { asyncRoute } from '../../shared/http.js';
import { hashPassword, verifyPassword } from './service.js';

const router = express.Router();

router.post('/api/auth/register', asyncRoute(async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '') || typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Enter a name, valid email, and password of at least 8 characters' });
  }
  const hash = await hashPassword(password);
  try {
    const result = await repository.query(
      "INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,'CUSTOMER') RETURNING id,name,email,role",
      [name.trim(), email.toLowerCase().trim(), hash]
    );
    const user = result.rows[0];
    res.status(201).json({ user, token: createToken(user) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'An account with this email already exists' });
    throw error;
  }
}));

router.post('/api/auth/login', asyncRoute(async (req, res) => {
  const { email, password } = req.body || {};
  const result = await repository.query('SELECT id,name,email,role,password_hash,is_active FROM users WHERE email=$1', [(email || '').toLowerCase().trim()]);
  const user = result.rows[0];
  if (!user || !(await verifyPassword(password || '', user.password_hash))) return res.status(401).json({ error: 'Email or password is incorrect' });
  if (!user.is_active) return res.status(403).json({ error: 'This account has been deactivated' });
  delete user.password_hash;
  delete user.is_active;
  res.json({ user, token: createToken(user) });
}));

router.get('/api/auth/me', authenticate, asyncRoute(async (req, res) => {
  const { rows } = await repository.query('SELECT id,name,email,role FROM users WHERE id=$1', [req.user.sub]);
  if (!rows[0]) return res.status(401).json({ error: 'Account no longer exists' });
  res.json({ user: rows[0] });
}));

router.patch('/api/auth/me', authenticate, asyncRoute(async (req, res) => {
  const name = req.body?.name?.trim();
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const { rows } = await repository.query('UPDATE users SET name=$1 WHERE id=$2 RETURNING id,name,email,role', [name, req.user.sub]);
  res.json({ user: rows[0] });
}));

export default router;
