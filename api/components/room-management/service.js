export function isValidRoomType({ name, capacity, price, unitCount }) {
  return Boolean(name?.trim())
    && Number.isInteger(Number(capacity)) && Number(capacity) >= 1
    && Number.isFinite(Number(price)) && Number(price) >= 0
    && Number.isInteger(Number(unitCount)) && Number(unitCount) >= 1 && Number(unitCount) <= 50;
}

export function isValidRoomTypePatch({ name, capacity, price, amenities }) {
  return !(name !== undefined && !name?.trim())
    && !(capacity !== undefined && (!Number.isInteger(Number(capacity)) || Number(capacity) < 1))
    && !(price !== undefined && (!Number.isFinite(Number(price)) || Number(price) < 0))
    && !(amenities !== undefined && (!Array.isArray(amenities) || amenities.some((item) => typeof item !== 'string')));
}
