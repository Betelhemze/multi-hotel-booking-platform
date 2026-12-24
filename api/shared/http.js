export const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

export const publicHotelFields = `
  h.id, h.name, h.city, h.country, h.address, h.description, h.image_url,
  h.rating, h.status, h.created_at`;

export const hotelQuery = `
  SELECT ${publicHotelFields},
    COALESCE(json_agg(DISTINCT jsonb_build_object(
      'id', rt.id, 'name', rt.name, 'description', rt.description,
      'capacity', rt.capacity, 'price', rt.price, 'amenities', rt.amenities
    )) FILTER (WHERE rt.id IS NOT NULL), '[]') AS room_types
  FROM hotels h LEFT JOIN room_types rt ON rt.hotel_id=h.id`;
