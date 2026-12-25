import { runTask } from './run.js';

await runTask((connection) => connection.migrate());
