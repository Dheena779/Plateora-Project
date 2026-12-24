import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveWebTarget } from './web-target.mjs';
import { createWebEntry } from '../server/web-entry.mjs';

function open(target) {
  const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [target], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', error => console.error(`Could not open ${target}: ${error.message}`));
  child.unref();
}

async function startInstalledWorkspace(resolveTarget) {
  if (process.platform !== 'win32' || !process.env.APPDATA || process.env.MALAR_WEB_ORIGIN || process.env.MALAR_DESKTOP_PROFILE) return;
  try {
    await resolveTarget();
    return;
  } catch {
    // The desktop app owns startup and opens the existing profile.
  }

  const programs = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  let shortcut = join(programs, 'Plateora.lnk');
  try {
    await access(shortcut);
  } catch {
    shortcut = join(programs, 'MALAR.lnk');
    try { await access(shortcut); } catch { return; }
  }

  console.log('Starting the installed Plateora workspace…');
  open(shortcut);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      await resolveTarget();
      return;
    } catch {
      await delay(500);
    }
  }
}

if (process.env.DB_PATH) {
  await import('../server/index.mjs');
} else {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Choose a valid local web entry port.');
  const origin = `http://127.0.0.1:${port}`;
  const resolveTarget = () => resolveWebTarget({ excludeOrigin: origin });
  const server = createWebEntry({ resolveTarget });
  const openBrowser = process.argv.includes('--open');

  server.on('error', async error => {
    if (error.code === 'EADDRINUSE' && openBrowser) {
      try {
        const ready = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(4000), redirect: 'error' });
        if ((ready.ok || ready.status === 503) && (await ready.json()).entryPointOnly === true) {
          if (!ready.ok) await startInstalledWorkspace(resolveTarget);
          open(origin);
          return;
        }
      } catch {
        // The occupied port does not identify a Plateora launcher.
      }
      await startInstalledWorkspace(resolveTarget);
      try {
        open((await resolveTarget()).origin);
        return;
      } catch {
        console.error('Open Plateora desktop, then select File → Open same workspace in browser.');
      }
    } else {
      console.error(error.code === 'EADDRINUSE' ? 'The Plateora web launcher port is already in use.' : error.message);
    }
    process.exitCode = 1;
  });

  server.listen(port, '127.0.0.1', async () => {
    console.log(`Plateora web launcher is running at ${origin}.`);
    if (openBrowser) {
      await startInstalledWorkspace(resolveTarget);
      open(origin);
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
}
