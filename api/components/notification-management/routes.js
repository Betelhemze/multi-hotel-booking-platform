import express from 'express';
import { repository } from './repository.js';
import { authenticate } from '../../shared/middleware/authentication.js';
import { asyncRoute } from '../../shared/http.js';
import { validateBigIntId } from '../../shared/validation.js';

const router = express.Router();
router.param('id', validateBigIntId);

router.get('/api/notifications', authenticate, asyncRoute(async (req, res) => {
  const { rows } = await repository.query('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [req.user.sub]);
  res.json({ notifications: rows });
}));

router.patch('/api/notifications/:id/read', authenticate, asyncRoute(async (req, res) => {
  const { rows } = await repository.query('UPDATE notifications SET is_read=TRUE WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.sub]);
  if (!rows[0]) return res.status(404).json({ error: 'Notification not found' });
  res.json({ notification: rows[0] });
}));

export default router;
