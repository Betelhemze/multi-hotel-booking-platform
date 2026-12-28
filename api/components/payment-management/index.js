import { createPaymentRuntime } from './service.js';
import { createPaymentRouter } from './routes.js';

export default createPaymentRouter(createPaymentRuntime());
