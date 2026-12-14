// Shared settings for the Connector launcher and helper: the connection folder,
// the Codex CLI version to run, and how to find npm.
import { access, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const appDir = dirname(fileURLToPath(import.meta.url));
// Child processes (npm exec, Codex) must find this same Node as plain `node`.
{
  const key = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
  const nodeDir = dirname(process.execPath);
  if ((process.env[key] ?? '').split(delimiter)[0] !== nodeDir) {
    process.env[key] = nodeDir + (process.env[key] ? delimiter + process.env[key] : '');
  }
}
export const root = resolve(process.env.TTPQ_CONNECTION_DIR || join(homedir(), 'TTPQ AI Studio Connection'));
export const logPath = join(root, 'connector.log');
// The Codex CLI version this plugin release was tested with.
export const verifiedCodexVersion = '0.177.3';
export const codexPackage = '@openai/codex';
// GitHub repository whose Releases carry release.json and the installer ZIPs.
export const releaseRepo = 'hatbuiinho/inpaint-kit';

// The product version: version.json ships in installed payloads; a source checkout reads the
// plugin manifest instead.
export async function productVersion() {
  for (const path of [join(appDir, 'version.json'), join(appDir, 'plugin', 'manifest.json')]) {
    try {
      const version = JSON.parse(await readFile(path, 'utf8')).version;
      if (isVersion(version)) return version;
    } catch {
      // Try the next location.
    }
  }
  return null;
}

// Written by the installers; absent when running from a source checkout.
export async function installInfo() {
  try {
    return JSON.parse(await readFile(join(appDir, 'install.json'), 'utf8'));
  } catch {
    return null;
  }
}
const codexConfigPath = join(root, 'codex.json');
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function isVersion(value) {
  return typeof value === 'string' && versionPattern.test(value);
}

export async function readCodexConfig() {
  let saved = {};
  try {
    saved = JSON.parse(await readFile(codexConfigPath, 'utf8')) ?? {};
  } catch {
    // Missing or unreadable: fall back to the verified version.
  }
  return {
    version: isVersion(saved.version) ? saved.version : verifiedCodexVersion,
    previous: isVersion(saved.previous) ? saved.previous : null,
    lastCheck: saved.lastCheck && typeof saved.lastCheck === 'object' ? saved.lastCheck : null,
  };
}

export async function writeCodexConfig(update) {
  const next = { ...await readCodexConfig(), ...update };
  const temporary = codexConfigPath + '.tmp';
  await writeFile(temporary, JSON.stringify(next, null, 2), { mode: 0o600 });
  await rename(temporary, codexConfigPath);
  return next;
}

export async function npmCli() {
  const paths = (process.env.Path ?? process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const path of [dirname(process.execPath), ...paths]) {
    const candidate = process.platform === 'win32'
      ? join(path, 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : join(path, 'npm');
    try {
      await access(candidate);
      const entry = await realpath(candidate);
      if (entry.endsWith('npm-cli.js')) return entry;
    } catch {
      // Try the next Node installation.
    }
  }
  throw new Error('Không tìm thấy npm. Cài Node.js 22+ kèm npm rồi mở lại Connector.');
}

// Arguments that run `command` with the chosen Codex CLI on PATH.
// npm exec runs the command through a shell and quotes the arguments but not the program, so
// a Node path with spaces ("Application Support", "TTPQ AI Studio") would break. Run plain
// `node` instead, with this Node's folder first on PATH (see the top of this file).
export function codexExecArgs(npm, version, command) {
  const [program, ...rest] = command;
  return [npm, 'exec', '--yes', '--package=' + codexPackage + '@' + version, '--',
    program === process.execPath ? 'node' : program, ...rest];
}

// Minimal check of an npm "engines.node" range against the running Node.
export function nodeSatisfies(range, version = process.versions.node) {
  if (typeof range !== 'string' || !range.trim()) return true;
  const current = version.split('.').map(Number);
  const compare = (a, b) => {
    for (let index = 0; index < 3; index++) {
      if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) - (b[index] ?? 0);
    }
    return 0;
  };
  const parse = text => text.replace(/^v/, '').split('.').map(part => Number(part.replace(/x|\*/i, '0')) || 0);
  return range.split('||').some(alternative => {
    const terms = alternative.trim().replace(/(>=|<=|>|<|\^|~|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
    if (!terms.length) return true;
    return terms.every(term => {
      const match = /^(>=|<=|>|<|\^|~|=)?(.+)$/.exec(term);
      if (!match) return true;
      const target = parse(match[2]);
      const order = compare(current, target);
      switch (match[1]) {
        case '>=': return order >= 0;
        case '>': return order > 0;
        case '<=': return order <= 0;
        case '<': return order < 0;
        case '^': return order >= 0 && current[0] === target[0];
        case '~': return order >= 0 && current[0] === target[0] && current[1] === target[1];
        default: return compare(current.slice(0, target.length), target) === 0;
      }
    });
  });
}
