import { success } from '../../lib/envelope.js';
import { router, type Deps } from '../../lib/router.js';
import { parseBody, requireUuid } from '../../lib/validate.js';
import { createAccount, listAccounts, updateAccount } from './accounts.js';
import { accountPatchSchema, newAccountSchema } from './accounts.schema.js';
import { allow } from './permissions.js';

export function accountRoutes({ db, now }: Deps) {
  const accounts = allow('accounts');
  return router()
    .get('/accounts', accounts, async (c) => c.json(success(await listAccounts(db))))
    .post('/accounts', accounts, async (c) => {
      const input = await parseBody(c, newAccountSchema);
      return c.json(success(await createAccount(db, input, now())), 201);
    })
    .patch('/accounts/:id', accounts, async (c) => {
      const id = requireUuid(c.req.param('id'));
      const change = await parseBody(c, accountPatchSchema);
      return c.json(success(await updateAccount(db, c.get('staff').id, id, change)));
    });
}
