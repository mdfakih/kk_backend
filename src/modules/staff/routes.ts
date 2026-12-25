import { router, type Deps } from '../../lib/router.js';
import type { Limiter } from '../../middleware/rate-limit.js';
import { requireStaff } from '../../middleware/staff-auth.js';
import { accountRoutes } from './accounts.routes.js';
import { staffAppointmentRoutes } from './appointments.routes.js';
import { authRoutes } from './auth.routes.js';
import { deskRoutes } from './desk.routes.js';
import { doctorRoutes } from './doctors.routes.js';

export function staffRoutes(deps: Deps, limiter: Limiter) {
  const protectedRoutes = router();
  protectedRoutes.use(requireStaff(deps));
  protectedRoutes.route('/', staffAppointmentRoutes(deps));
  protectedRoutes.route('/', deskRoutes(deps));
  protectedRoutes.route('/', accountRoutes(deps));
  protectedRoutes.route('/', doctorRoutes(deps));

  const staff = router();
  staff.route('/', authRoutes(deps, limiter));
  staff.route('/', protectedRoutes);
  return staff;
}
