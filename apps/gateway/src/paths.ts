import { homedir } from 'node:os';
import { join } from 'node:path';

export interface AppPaths {
  dataDir: string;
  dbPath: string;
  configPath: string;
  statePath: string;
  pidPath: string;
  logPath: string;
}

export function resolveAppPaths(overrideDir?: string): AppPaths {
  let dataDir = overrideDir || process.env.STITCH_ORCHESTRATOR_DATA_DIR;
  if (!dataDir) {
    if (process.platform === 'win32') {
      dataDir = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'stitch-orchestrator');
    } else if (process.platform === 'darwin') {
      dataDir = join(homedir(), 'Library', 'Application Support', 'stitch-orchestrator');
    } else {
      dataDir = join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'stitch-orchestrator');
    }
  }
  return {
    dataDir,
    dbPath: join(dataDir, 'gateway.sqlite'),
    configPath: join(dataDir, 'config.json'),
    statePath: join(dataDir, 'runtime-state.json'),
    pidPath: join(dataDir, 'gateway.pid'),
    logPath: join(dataDir, 'gateway.log')
  };
}
