import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';

function windowsEnv(env, name) {
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find(key => key.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

function isFile(file) {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EACCES' || error.code === 'EPERM') return false;
    throw error;
  }
}

function findWindowsFile(name, searchPath, extensions) {
  const explicit = /[\\/]|^[a-z]:/i.test(name);
  for (const item of explicit ? [''] : searchPath.split(';')) {
    const directory = item.replace(/^"(.*)"$/, '$1');
    // An empty PATH entry must not silently run a program in the workspace.
    if (!explicit && !directory) continue;
    const base = resolve(directory, name);
    for (const extension of extensions) {
      const file = base + extension;
      if (isFile(file)) return file;
    }
  }
  return undefined;
}

/** Build a native argv invocation for spawn or spawnSync. Never invoke a shell. */
export function dshInvocation(args, env = process.env) {
  if (process.platform !== 'win32') return { command: env.DSH_PI_DSH || 'dsh', args, env };

  const requested = windowsEnv(env, 'DSH_PI_DSH') || 'dsh';
  const searchPath = windowsEnv(env, 'PATH') ?? windowsEnv(process.env, 'PATH') ?? '';
  const ext = extname(requested).toLowerCase();
  const extensions = ext === '.exe' || ext === '.cmd' ? [''] : ext ? [] :
    (windowsEnv(env, 'PATHEXT') ?? '.EXE;.CMD').toLowerCase().split(';')
      .filter(extension => extension === '.exe' || extension === '.cmd');
  const executable = findWindowsFile(requested, searchPath, extensions);
  if (!executable) {
    throw new Error(`Could not find DSH executable "${requested}"; install @deepseek-ai/dsh or set DSH_PI_DSH to a .exe or npm .cmd shim`);
  }
  if (extname(executable).toLowerCase() === '.exe') return { command: executable, args, env };

  // npm's Node shim passes its JS entry and %* to Node. Read the entry as
  // data and start it directly, so cmd cannot expand argv or path contents.
  const shim = readFileSync(executable, 'utf8');
  const entry = /(?:^|[ \t])(?:"%_prog%"|"%(?:dp0%|~dp0)[/\\]node\.exe"|"?node(?:\.exe)?"?)[ \t]+"%(?:dp0%|~dp0)[/\\]([^"\r\n]+\.[cm]?js)"[ \t]+%\*[ \t]*\r?$/im.exec(shim)?.[1];
  const directory = dirname(executable);
  const script = entry && join(directory, entry.replaceAll('\\', sep));
  if (!script || !isFile(script)) {
    throw new Error(`Could not resolve a Node entry from DSH shim "${executable}"; reinstall @deepseek-ai/dsh with npm or set DSH_PI_DSH to a native .exe`);
  }
  const sibling = join(directory, 'node.exe');
  const node = isFile(sibling) ? sibling : findWindowsFile('node.exe', searchPath, ['']);
  if (!node) throw new Error(`Could not find node.exe for DSH shim "${executable}"; install Node.js and add it to PATH`);
  return { command: node, args: [script, ...args], env };
}

/**
 * Preview builds on the 0.4 line, starting at 0.4.0-alpha.2. The stable
 * channel stays on the current stable kernel until the 0.4 line is released.
 */
export function compatibleDshVersion(version) {
  const match = /^0\.4\.(0|[1-9]\d*)(?:-(alpha|rc)\.(0|[1-9]\d*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.exec(version);
  if (match === null) return false;
  if (match[2] === undefined) return true;
  return match[2] === 'alpha' ? Number(match[3]) >= 2 : Number(match[3]) >= 1;
}
