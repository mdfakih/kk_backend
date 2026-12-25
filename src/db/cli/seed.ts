import { seed } from '../seed.js';
import { runTask } from './run.js';

await runTask(({ db }, env) => seed(db, env));
