const userSchema = {
  type: 'object',
  required: ['id', 'name', 'email', 'role'],
  properties: {
    id: { type: 'string', pattern: '^[1-9][0-9]*$' },
    name: { type: 'string' },
    email: { type: 'string', format: 'email' },
    role: { type: 'string', enum: ['CUSTOMER', 'HOTEL_MANAGER', 'ADMIN'] }
  }
};

const authResponseSchema = {
  type: 'object',
  required: ['user', 'token'],
  properties: {
    user: { $ref: '#/components/schemas/User' },
    token: { type: 'string', minLength: 1 }
  }
};

const userProfileResponseSchema = {
  type: 'object',
  required: ['user'],
  properties: {
    user: { $ref: '#/components/schemas/User' }
  }
};

const hotelSchema = {
  type: 'object',
  required: ['id', 'name', 'city'],
  properties: {
    id: { type: 'string', pattern: '^[1-9][0-9]*$' },
    name: { type: 'string', minLength: 1 },
    city: { type: 'string', minLength: 1 }
  }
};
const hotelListSchema = {
  type: 'object',
  required: ['hotels'],
  properties: { hotels: { type: 'array', items: { $ref: '#/components/schemas/Hotel' } } }
};
const bookingSchema = {
  type: 'object',
  required: ['id', 'reference', 'status', 'total'],
  properties: {
    id: { type: 'string', pattern: '^[1-9][0-9]*$' },
    reference: { type: 'string', minLength: 1 },
    status: { type: 'string', enum: ['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'] },
    total: { type: 'string', pattern: '^[0-9]+(?:\\.[0-9]{1,2})?$' }
  }
};
const paymentSchema = {
  type: 'object',
  required: ['id', 'booking_id', 'status', 'amount', 'currency'],
  properties: {
    id: { type: 'string', pattern: '^[1-9][0-9]*$' },
    booking_id: { type: 'string', pattern: '^[1-9][0-9]*$' },
    status: { type: 'string', enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'INCOMPLETE', 'BLOCKED', 'REFUNDED', 'REFUND_REQUIRED'] },
    amount: { type: 'string', pattern: '^[0-9]+(?:\\.[0-9]{1,2})?$' },
    currency: { type: 'string', enum: ['ETB'] }
  }
};

const jsonResponse = (description, schema) => ({
  description,
  content: { 'application/json': { schema } }
});

const genericResponse = { 200: { description: 'Successful response' } };
const endpointMethods = [
  ['/health', ['get']],
  ['/auth/register', ['post']], ['/auth/login', ['post']], ['/auth/me', ['get', 'patch']],
  ['/hotels', ['get', 'post']], ['/hotels/mine', ['get']], ['/hotels/applications', ['post']], ['/hotels/applications/mine', ['get']], ['/hotels/{id}', ['get', 'patch']],
  ['/hotels/{id}/approve', ['patch']], ['/hotels/{id}/reject', ['patch']],
  ['/rooms/availability', ['get']], ['/rooms/calendar', ['get']], ['/room-types', ['post']],
  ['/room-types/{id}', ['patch', 'delete']], ['/room-types/{id}/rooms', ['post']],
  ['/rooms/mine', ['get']], ['/rooms/{id}', ['patch']], ['/rooms/{id}/availability', ['patch']],
  ['/bookings', ['post']], ['/bookings/my', ['get']], ['/bookings/{id}', ['get']], ['/bookings/{id}/cancel', ['patch']],
  ['/payments', ['post']], ['/payments/{id}/verify', ['post']], ['/payments/{id}/cancel', ['post']],
  ['/payments/chapa/webhook', ['post']],
  ['/notifications', ['get']], ['/notifications/{id}/read', ['patch']],
  ['/dashboard', ['get']], ['/customer/dashboard', ['get']], ['/admin/hotels', ['get']], ['/admin/hotels/{id}', ['get']], ['/admin/users', ['get']],
  ['/admin/users/{id}', ['get']], ['/admin/settings', ['get']],
  ['/admin/users/{id}/role', ['patch']], ['/admin/users/{id}/status', ['patch']],
  ['/admin/bookings', ['get']], ['/admin/reports', ['get']],
  ['/reports/bookings', ['get']], ['/admin/activity', ['get']]
];

const paths = Object.fromEntries(endpointMethods.map(([path, methods]) => [
  path,
  Object.fromEntries(methods.map((method) => [method, { responses: genericResponse }]))
]));

paths['/auth/register'].post = {
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['name', 'email', 'password'],
          properties: {
            name: { type: 'string', minLength: 1 },
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 8 }
          }
        }
      }
    }
  },
  responses: {
    201: jsonResponse('Customer account created', authResponseSchema),
    400: { description: 'Invalid registration details' },
    409: { description: 'Email already registered' }
  }
};

paths['/auth/login'].post = {
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 1 }
          }
        }
      }
    }
  },
  responses: {
    200: jsonResponse('Authenticated user and bearer token', authResponseSchema),
    401: { description: 'Invalid credentials' }
  }
};

paths['/auth/me'].get = {
  security: [{ bearerAuth: [] }],
  responses: {
    200: jsonResponse('Current authenticated profile', userProfileResponseSchema),
    401: { description: 'Authentication required or session invalid' }
  }
};

paths['/hotels'].get = {
  responses: { 200: jsonResponse('Approved hotel listings', hotelListSchema) }
};
paths['/hotels/{id}'].get = {
  parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[1-9][0-9]*$' } }],
  responses: {
    200: jsonResponse('Approved hotel details', { type: 'object', required: ['hotel'], properties: { hotel: { $ref: '#/components/schemas/Hotel' } } }),
    400: { description: 'Malformed hotel identifier' },
    404: { description: 'Hotel not found' }
  }
};
paths['/bookings'].post = {
  security: [{ bearerAuth: [] }],
  requestBody: {
    required: true,
    content: { 'application/json': { schema: {
      type: 'object', required: ['roomId', 'checkIn', 'checkOut', 'guests'],
      properties: {
        roomId: { type: 'string', pattern: '^[1-9][0-9]*$' },
        checkIn: { type: 'string', format: 'date' },
        checkOut: { type: 'string', format: 'date' },
        guests: { type: 'integer', minimum: 1 }
      }
    } } }
  },
  responses: {
    201: jsonResponse('Pending booking created', { type: 'object', required: ['booking'], properties: { booking: { $ref: '#/components/schemas/Booking' } } }),
    400: { description: 'Invalid room identifier or stay' }
  }
};
paths['/bookings/{id}/cancel'].patch = {
  security: [{ bearerAuth: [] }],
  parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[1-9][0-9]*$' } }],
  responses: {
    200: jsonResponse('Reservation cancelled', { type: 'object', required: ['booking'], properties: { booking: { $ref: '#/components/schemas/Booking' } } }),
    400: { description: 'Reservation can no longer be cancelled' },
    404: { description: 'Booking not found' }
  }
};
paths['/payments'].post = {
  security: [{ bearerAuth: [] }],
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['bookingId'],
          properties: { bookingId: { type: 'string', pattern: '^[1-9][0-9]*$' } }
        }
      }
    }
  },
  responses: {
    201: jsonResponse('Payment initiated', { type: 'object', required: ['payment'], properties: { payment: { $ref: '#/components/schemas/Payment' } } }),
    400: { description: 'Invalid booking identifier' }
  }
};
paths['/payments/{id}/verify'].post = {
  security: [{ bearerAuth: [] }],
  parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[1-9][0-9]*$' } }],
  responses: {
    200: jsonResponse('Verified payment result', { type: 'object', required: ['payment'], properties: { payment: { $ref: '#/components/schemas/Payment' } } }),
    400: { description: 'Malformed payment identifier' },
    502: { description: 'Payment provider verification failed' }
  }
};

export const openApiDefinition = {
  openapi: '3.0.3',
  info: { title: 'GrandStay API', version: '1.0.0', description: 'Multi-hotel booking platform API' },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: { User: userSchema, Hotel: hotelSchema, Booking: bookingSchema, Payment: paymentSchema }
  },
  paths
};
