import bcrypt from 'bcryptjs';
import { pool } from './db.js';

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock($1, $2)', [713842, 2]);
  const password = await bcrypt.hash('GrandStay2026!', 12);
  const users = {};
  for (const [key, name, email, role] of [
    ['manager1', 'Maya Chen', 'manager@grandstay.test', 'HOTEL_MANAGER'],
    ['manager2', 'Daniel Brooks', 'manager2@grandstay.test', 'HOTEL_MANAGER'],
    ['customer', 'Jordan Lee', 'guest@grandstay.test', 'CUSTOMER'],
    ['customer2', 'Avery Morgan', 'guest2@grandstay.test', 'CUSTOMER'],
    ['customer3', 'Sam Taylor', 'guest3@grandstay.test', 'CUSTOMER']
  ]) {
    const result = await client.query(
      `INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,$4)
       ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name, role=EXCLUDED.role
       RETURNING id`,
      [name, email, password, role]
    );
    users[key] = result.rows[0].id;
  }

  const properties = [
    [users.manager1, 'The Harborview Grand', 'Seattle', 'United States', 'An elegant waterfront retreat with sweeping marina views and thoughtful hospitality.', '/images/harborview.png', 4.9],
    [users.manager2, 'Alpine Crest Lodge', 'Denver', 'United States', 'A contemporary mountain hideaway close to downtown and the Rocky Mountain trails.', '/images/alpine.png', 4.8],
    [null, 'Azure Bay Resort', 'San Diego', 'United States', 'A sunlit coastal escape with oceanfront dining and quiet, spacious rooms.', '/images/azure.png', 4.7]
  ];
  const hotelIds = [];
  for (const [manager, name, city, country, description, image, rating] of properties) {
    const hotel = await client.query(
      `INSERT INTO hotels (manager_id,name,city,country,address,description,image_url,rating,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'APPROVED')
       ON CONFLICT (name,city) DO UPDATE SET manager_id=COALESCE(EXCLUDED.manager_id,hotels.manager_id), description=EXCLUDED.description, image_url=EXCLUDED.image_url, status='APPROVED'
       RETURNING id`,
      [manager, name, city, country, `${city}, ${country}`, description, image, rating]
    );
    hotelIds.push(hotel.rows[0].id);
  }
  for (const hotelId of hotelIds) {
    const exists = await client.query('SELECT 1 FROM room_types WHERE hotel_id=$1 LIMIT 1', [hotelId]);
    if (exists.rowCount) continue;
    const types = [
      ['Deluxe King', 'A bright room with a king bed and city or garden views.', 2, 219, ['Wi-Fi', 'Breakfast', 'Air conditioning']],
      ['Harbor Suite', 'A generous suite with a separate lounge and premium views.', 4, 349, ['Wi-Fi', 'Breakfast', 'Lounge', 'Ocean view']],
      ['Classic Twin', 'A comfortable twin room for friends and families.', 3, 179, ['Wi-Fi', 'Air conditioning']]
    ];
    for (const [name, description, capacity, price, amenities] of types) {
      const roomType = await client.query(
        'INSERT INTO room_types (hotel_id,name,description,capacity,price,amenities) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [hotelId, name, description, capacity, price, amenities]
      );
      for (let index = 1; index <= 3; index++) {
        await client.query(
          'INSERT INTO rooms (hotel_id,room_type_id,room_number) VALUES ($1,$2,$3) ON CONFLICT (hotel_id,room_number) DO NOTHING',
          [hotelId, roomType.rows[0].id, `${String(roomType.rows[0].id).padStart(2, '0')}${index}`]
        );
      }
    }
  }
  const firstHotelRooms = await client.query(
    'SELECT r.id,rt.price FROM rooms r JOIN room_types rt ON rt.id=r.room_type_id WHERE r.hotel_id=$1 AND r.is_active ORDER BY r.id LIMIT 2',
    [hotelIds[0]]
  );
  const dateOffset = (days) => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const demoBookings = [];
  for (const [index, customer, room, checkInOffset, nights, status, paymentStatus] of [
    [1, users.customer, firstHotelRooms.rows[0], 21, 3, 'CONFIRMED', 'SUCCEEDED'],
    [2, users.customer2, firstHotelRooms.rows[1], 42, 2, 'CANCELLED', 'REFUNDED']
  ]) {
    const reference = `GS-${new Date().getUTCFullYear()}-100${index}`;
    const checkIn = dateOffset(checkInOffset);
    const checkOut = dateOffset(checkInOffset + nights);
    const total = Number(room.price) * nights;
    const inserted = await client.query(
      `INSERT INTO bookings (reference,customer_id,room_id,check_in,check_out,guests,total,status)
       VALUES ($1,$2,$3,$4,$5,2,$6,$7)
       ON CONFLICT (reference) DO NOTHING RETURNING id`,
      [reference, customer, room.id, checkIn, checkOut, total, status]
    );
    const booking = inserted.rows[0] || (await client.query('SELECT id FROM bookings WHERE reference=$1', [reference])).rows[0];
    await client.query(
      `INSERT INTO payments (booking_id,provider_reference,amount,status)
       VALUES ($1,$2,$3,$4) ON CONFLICT (provider_reference) DO NOTHING`,
      [booking.id, `MOCK-SEED-${reference}`, total, paymentStatus]
    );
    demoBookings.push({ reference, customer, status });
  }
  const [confirmed, cancelled] = demoBookings;
  const notifications = [
    [confirmed.customer, 'Booking confirmed', `${confirmed.reference} at The Harborview Grand is ready for your trip.`],
    [users.manager1, 'Upcoming reservation', `${confirmed.reference} is a confirmed Harborview stay.`],
    [users.customer2, 'Reservation cancelled', `${cancelled.reference} has been cancelled.`]
  ];
  for (const [userId, title, body] of notifications) {
    await client.query(
      `INSERT INTO notifications (user_id,title,body)
       SELECT $1,$2,$3 WHERE NOT EXISTS (
         SELECT 1 FROM notifications WHERE user_id=$1 AND title=$2 AND body=$3
       )`,
      [userId, title, body]
    );
  }
  await client.query('COMMIT');
  console.log('Seeded demo accounts, hotel inventory, sample bookings, and notifications.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
