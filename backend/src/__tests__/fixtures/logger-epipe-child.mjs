/**
 * Child process for the EPIPE regression test.
 *
 * It logs on a timer and its own stdout is a pipe the parent will close. The point
 * is to reproduce the real failure: a write to a closed console pipe throws
 * `EPIPE`, and a logger that lets that throw out of itself turns a lost console
 * into an unresponsive process.
 *
 * It exits on its own schedule so the test can distinguish "still running and
 * healthy" from "wedged in a crash loop".
 */
import { logger } from '../../core/utils/logger.js';

// The parent waits for this before closing the pipe, so the breakage is
// attributable rather than a race with process start-up.
process.stdout.write('READY\n');

let ticks = 0;
const timer = setInterval(() => {
  ticks += 1;
  logger.info(`tick ${ticks}`);
  logger.error(`tick-error ${ticks}`);
}, 25);

setTimeout(() => {
  clearInterval(timer);
  process.stdout.write(`SURVIVED ${ticks}\n`);
  process.exit(0);
}, 3500);
