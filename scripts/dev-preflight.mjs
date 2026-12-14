// Preflight for `bun run dev` — makes the dev server idempotent and always
// current. Before Astro starts it:
//   1. Kills any STALE Cynario dev server (from EITHER the canonical ~/cynario
//      repo OR the old /mnt/c snapshot), so re-running `bun run dev` cleanly
//      takes over instead of leaving a zombie serving two-day-old code.
//   2. Reports whether Cynario's home port (4321) is held by a DIFFERENT
//      project — we do NOT kill other projects; the fix for running several at
//      once is to give each its own port (see the note it prints).
// It never touches non-Cynario processes and never kills its own launcher chain.
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { execSync } from 'node:child_process';

const PORT = 4321;
const self = process.pid;

// Walk our own parent chain so we never SIGTERM the shell/bun that launched us.
const ancestors = new Set([self]);
for (let pid = self, i = 0; pid > 1 && i < 25; i++) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    ancestors.add(pid);
    pid = ppid;
  } catch {
    break;
  }
}

const isAstroDev = (cmd) => /\bastro\b/.test(cmd) && /(^|[\s/])dev(\s|$)/.test(cmd);
const isCynarioCwd = (cwd) => /(^|\/)cynario$/.test(cwd || '');

let killed = 0;
for (const name of readdirSync('/proc')) {
  const pid = Number(name);
  if (!Number.isInteger(pid) || ancestors.has(pid)) continue;
  let cmd, cwd;
  try {
    cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    cwd = readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    continue; // process vanished or not ours to inspect
  }
  if (isAstroDev(cmd) && isCynarioCwd(cwd)) {
    try {
      process.kill(pid, 'SIGTERM');
      killed++;
      const where = cwd.startsWith('/mnt/c') ? ' (⚠ stale /mnt/c snapshot)' : '';
      console.log(`  ↳ stopped stale Cynario dev server — pid ${pid}${where}`);
    } catch {
      /* already gone */
    }
  }
}
if (killed === 0) console.log('  ↳ no stale Cynario dev server running — clean start');

// Is our home port held by something that ISN'T a Cynario dev server we just cleared?
try {
  const listening = execSync('ss -ltn 2>/dev/null || true', { encoding: 'utf8' });
  if (new RegExp(`[:.]${PORT}\\b`).test(listening) && killed === 0) {
    console.log(
      `  ↳ ⚠ port ${PORT} is held by ANOTHER project. Cynario will use the next free port ` +
        `(watch the URL below). To run both at once, give that project its own port.`
    );
  }
} catch {
  /* ss unavailable — non-fatal */
}
