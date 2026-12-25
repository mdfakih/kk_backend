import { success } from '../../lib/envelope.js';
import { router, type Deps } from '../../lib/router.js';
import { parseBody, parseQuery, requireUuid } from '../../lib/validate.js';
import { rangeQuery } from '../availability/routes.js';
import { deskAvailability } from '../availability/service.js';
import {
  addLeave, getDoctor, listDoctors, listLeave, patchDoctor, removeLeave, replaceSessions,
} from './doctors.js';
import { allow, doctorScope } from './permissions.js';
import { doctorPatchSchema, leaveSchema, sessionsSchema } from './schema.js';

export function doctorRoutes({ db, now }: Deps) {
  const read = allow('doctors.read');
  const write = allow('doctors.write');
  const leave = allow('leave');

  return router()
    .get('/doctors', read, async (c) =>
      c.json(success(await listDoctors(db, now(), doctorScope(c.get('staff'))))),
    )
    .get('/doctors/:slug/availability', read, async (c) => {
      const { from, days } = parseQuery(c, rangeQuery);
      const at = now();
      const doctor = await getDoctor(db, at, c.req.param('slug'), doctorScope(c.get('staff')));
      return c.json(success(await deskAvailability(db, at, doctor, from, days)));
    })
    .patch('/doctors/:slug', write, async (c) => {
      const change = await parseBody(c, doctorPatchSchema);
      return c.json(success(await patchDoctor(db, now(), c.req.param('slug'), change)));
    })
    .put('/doctors/:slug/sessions', write, async (c) => {
      const { sessions } = await parseBody(c, sessionsSchema);
      return c.json(success(await replaceSessions(db, now(), c.req.param('slug'), sessions)));
    })
    .get('/doctors/:slug/leave', leave, async (c) => {
      const scope = doctorScope(c.get('staff'));
      return c.json(success(await listLeave(db, now(), c.req.param('slug'), scope)));
    })
    .post('/doctors/:slug/leave', leave, async (c) => {
      const input = await parseBody(c, leaveSchema);
      const scope = doctorScope(c.get('staff'));
      return c.json(success(await addLeave(db, now(), c.req.param('slug'), input, scope)), 201);
    })
    .delete('/leave/:id', leave, async (c) => {
      const id = requireUuid(c.req.param('id'));
      return c.json(success(await removeLeave(db, id, doctorScope(c.get('staff')))));
    });
}
