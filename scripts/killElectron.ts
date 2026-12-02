import { spawnSync } from 'node:child_process';

// Kills every running Electron (dev) process and its helpers: `npm run kill:electron`.
const [command, args] =
  process.platform === 'win32'
    ? ['taskkill', ['/F', '/IM', 'electron.exe', '/T']]
    : ['pkill', ['-9', '-x', 'Electron']];

spawnSync(command, args, { stdio: 'inherit' });
