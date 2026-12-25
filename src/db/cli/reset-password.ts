import { resetStaffPassword } from '../seed.js';
import { runTask } from './run.js';

await runTask(async ({ db }, env) => {
  const changed = await resetStaffPassword(db, env);
  if (!changed) {
    console.error('Nothing changed: STAFF_EMAIL and STAFF_PASSWORD must be set, and the account must exist.');
    process.exitCode = 1;
  }
});
