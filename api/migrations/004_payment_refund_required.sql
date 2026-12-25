ALTER TABLE payments
  DROP CONSTRAINT IF EXISTS payments_status_check;

ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED', 'REFUND_REQUIRED'));

UPDATE payments p
SET status='REFUND_REQUIRED'
FROM bookings b
WHERE b.id=p.booking_id
  AND b.status='CANCELLED'
  AND p.status='SUCCEEDED';
