const BIGINT_MAX = '9223372036854775807';

export function isValidBigIntId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return false;
  return value.length < BIGINT_MAX.length
    || (value.length === BIGINT_MAX.length && value <= BIGINT_MAX);
}

export function validateBigIntId(req, res, next, value) {
  if (!isValidBigIntId(value)) {
    return res.status(400).json({ error: 'Invalid resource ID' });
  }
  next();
}
