import { success } from '../../lib/envelope.js';
import { AppError } from '../../lib/errors.js';
import { router, type Deps, type SessionUser } from '../../lib/router.js';
import { parseBody, parseQuery, requireUuid } from '../../lib/validate.js';
import { changeStatus, listAppointments } from './appointments.js';
import { deskBookingSchema, detailsSchema, moveSchema } from './booking.schema.js';
import { correctDetails, createByDesk, moveAppointment } from './desk-booking.js';
import { allow, assertMaySetStatus, doctorScope } from './permissions.js';
import { appointmentsQuery, statusSchema } from './schema.js';
import { summary } from './summary.js';

/** A doctor filtering for a colleague is asking for data that, to them, does not exist. */
function assertOwnFilter(user: SessionUser, doctor: string | undefined) {
  if (user.role === 'doctor' && doctor !== undefined && doctor !== user.doctor?.slug) {
    throw new AppError('NOT_FOUND');
  }
}

export function staffAppointmentRoutes({ db, now }: Deps) {
  const read = allow('appointments.read');
  const mark = allow('appointments.mark');
  const manage = allow('appointments.manage');

  return router()
    .get('/summary', read, async (c) =>
      c.json(success(await summary(db, now(), doctorScope(c.get('staff'))))),
    )
    .get('/appointments', read, async (c) => {
      const query = parseQuery(c, appointmentsQuery);
      const user = c.get('staff');
      assertOwnFilter(user, query.doctor);
      const { rows, meta } = await listAppointments(db, query, now(), doctorScope(user));
      return c.json(success(rows, meta));
    })
    .post('/appointments', manage, async (c) => {
      const input = await parseBody(c, deskBookingSchema);
      const { row, created } = await createByDesk(db, input, now());
      return c.json(success(row), created ? 201 : 200);
    })
    .patch('/appointments/:id', mark, async (c) => {
      const id = requireUuid(c.req.param('id'));
      const input = await parseBody(c, statusSchema);
      const user = c.get('staff');
      assertMaySetStatus(user, input.status);
      return c.json(success(await changeStatus(db, id, input, now(), doctorScope(user))));
    })
    .post('/appointments/:id/move', manage, async (c) => {
      const id = requireUuid(c.req.param('id'));
      const input = await parseBody(c, moveSchema);
      return c.json(success(await moveAppointment(db, id, input, now())));
    })
    .patch('/appointments/:id/details', manage, async (c) => {
      const id = requireUuid(c.req.param('id'));
      const change = await parseBody(c, detailsSchema);
      return c.json(success(await correctDetails(db, id, change, now())));
    });
}
