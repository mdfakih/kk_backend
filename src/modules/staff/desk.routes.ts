import { z } from 'zod';
import { success } from '../../lib/envelope.js';
import { AppError } from '../../lib/errors.js';
import { router, type Deps } from '../../lib/router.js';
import { parse, parseBody, parseQuery, requireUuid } from '../../lib/validate.js';
import { listInbox, setInboxStatus } from './inbox.js';
import { allow } from './permissions.js';
import { posterStats } from './posters.js';
import { inboxQuery, INBOX_STATUSES, INBOX_TYPES } from './schema.js';

/** Office work: the messages inbox and the printed posters. */
export function deskRoutes({ db, now }: Deps) {
  const messages = allow('messages');

  return router()
    .get('/inbox', messages, async (c) => {
      const { rows, meta } = await listInbox(db, parseQuery(c, inboxQuery));
      return c.json(success(rows, meta));
    })
    .patch('/inbox/:type/:id', messages, async (c) => {
      const type = INBOX_TYPES.find((candidate) => candidate === c.req.param('type'));
      if (!type) throw new AppError('NOT_FOUND');
      const id = requireUuid(c.req.param('id'));
      const body = await parseBody(c, z.object({ status: z.string() }));
      const { status } = parse(z.object({ status: z.enum(INBOX_STATUSES[type]) }), body);
      return c.json(success(await setInboxStatus(db, type, id, status)));
    })
    .get('/posters', messages, async (c) => c.json(success(await posterStats(db, now()))));
}
