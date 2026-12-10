/**
 * Starts Packet Tracer for the exam viewer, then exits immediately.
 *
 * ## Why this exists
 *
 * The viewer must outlive the backend that opened it — that is the whole point of a durable
 * expiry. A detached child is **not** enough on Windows: `detached: true` gives the child
 * its own process group, but its `ParentProcessId` is still the backend, and a **tree kill**
 * (`taskkill /T`, which is what `nodemon` uses on a restart, and what an IDE's stop button
 * can do) walks parent-to-child and reaches it anyway.
 *
 * That was measured, not assumed: a viewer whose parent was the backend pid died within six
 * seconds of a nodemon file-change restart, and the recovery pass correctly answered `gone`.
 *
 * Starting Packet Tracer from a process that exits removes the link. Once this launcher is
 * gone, Packet Tracer's recorded parent is a pid that no longer exists, so a tree kill
 * rooted at the backend has no path to it.
 *
 * ## The contract
 *
 * It prints Packet Tracer's pid on stdout and exits 0, so the caller can keep tracking the
 * **real** process rather than this temporary one. Nothing else is written to stdout.
 *
 * It deliberately does not wait for Packet Tracer: the caller needs the pid, not the
 * lifetime.
 */

import { spawn } from 'node:child_process';

const [executable, filePath] = process.argv.slice(2);

if (!executable || !filePath) {
  process.stderr.write('launcher: expected <executable> <file>\n');
  process.exit(2);
}

let child;
try {
  child = spawn(executable, [filePath], {
    // Detached so the new process is not tied to this one's console or group; combined
    // with this launcher exiting, Packet Tracer ends up with no live parent at all.
    detached: true,
    stdio: 'ignore',
  });
} catch (error) {
  process.stderr.write(
    `launcher: could not start Packet Tracer: ${error.message}\n`,
  );
  process.exit(3);
}

if (!child.pid) {
  process.stderr.write('launcher: Packet Tracer started without a pid\n');
  process.exit(3);
}

// The one line the caller parses.
process.stdout.write(String(child.pid));

child.unref();

// Exit without waiting: the point is to leave Packet Tracer parentless.
process.exit(0);
