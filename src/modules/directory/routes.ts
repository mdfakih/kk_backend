import { success } from '../../lib/envelope.js';
import { router, type Deps } from '../../lib/router.js';
import { localNow } from '../../lib/time.js';
import { toDoctor } from './mapper.js';
import { findSchedules, listSpecialities } from './repository.js';

export function directoryRoutes({ db, now }: Deps) {
  return router().get('/directory', async (c) => {
    const doctors = await findSchedules(db, localNow(now()).date, { activeOnly: true });
    return c.json(
      success({ specialities: await listSpecialities(db), doctors: doctors.map(toDoctor) }),
    );
  });
}
