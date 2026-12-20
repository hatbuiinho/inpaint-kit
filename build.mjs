#!/usr/bin/env node
// Build UXP packages and installer ZIPs for a GitHub Release.
//
//   node build.mjs             → dist/TTPQ AI Studio.ccx
//   node build.mjs --indesign  → dist/TTPQ-Dan-Trang.ccx
//   node build.mjs --windows   → also dist/TTPQ-AI-Studio-Windows.zip
//   node build.mjs --macos     → also dist/TTPQ-AI-Studio-macOS.zip
//   node build.mjs --release   → both ZIPs, InDesign CCX and dist/release.json
//   node build.mjs --publish   → --release, then create GitHub release vX.Y.Z with gh and upload
//                                 (add --replace to re-upload files to an existing release)
//
// A .ccx is a ZIP with manifest.json at its root. No dependencies: the ZIP writer is below.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const repo = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(repo, 'plugin');
const distDir = join(repo, 'dist');
const ccxName = 'TTPQ AI Studio.ccx';
const indesignCcxName = 'TTPQ-Dan-Trang.ccx';
const windowsZipName = 'TTPQ-AI-Studio-Windows.zip';
const macosZipName = 'TTPQ-AI-Studio-macOS.zip';
const releaseRepo = 'hatbuiinho/inpaint-kit';
const minNode = '22.0.0';
// Keep this at the oldest Connector that can run the shipped InDesign panel.
const indesignMinConnector = '0.12.6';
const connectorFiles = ['helper.mjs', 'codex.mjs', 'claude.mjs', 'probe.mjs', 'connector-launch.mjs', 'connector-config.mjs', 'updater.mjs', 'plugin-storage.mjs', 'clipboard.mjs', 'ps-agent.mjs', 'rewrite.mjs', 'layout.mjs', 'translate.mjs', 'scenes.mjs', 'direction.mjs', 'check.mjs', 'storyboard.mjs', 'picture.mjs', 'figures.mjs', 'photoshop.mjs', 'antigravity.mjs', 'chrome.mjs', 'flow.mjs', 'chatgpt.mjs'];
const skipped = /^(\.|Thumbs\.db$|Desktop\.ini$)/i;

// ---- ZIP writer (store + deflate, no ZIP64: packages here are small) ----
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, modified } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const deflated = deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const crc = crc32(data);
    const { time, date } = dosDateTime(modified);
    const flags = /[^\x20-\x7e]/.test(name) ? 0x0800 : 0;
    const mode = executable(name) ? 0o100755 : 0o100644;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // made by Unix, so unzip keeps the permission bits below
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function executable(name) {
  return /\.command$/.test(name);
}

// ---- Helpers ----
async function listFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (skipped.test(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

async function entry(path, name) {
  const [data, info] = await Promise.all([readFile(path), stat(path)]);
  return { name, data, modified: info.mtime };
}

function fail(message) {
  throw new Error(message);
}

// Every relative require()/import and <script src> must point at a packaged file.
function checkReferences(files, read) {
  const names = new Set(files);
  const problems = [];
  for (const name of files) {
    if (!/\.(m?js|html)$/.test(name)) continue;
    const text = read(name);
    const patterns = [/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g, /from\s+['"](\.{1,2}\/[^'"]+)['"]/g,
      /<script[^>]+src=["']([^"':]+)["']/g];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const target = join(dirname(name), match[1]).split(sep).join('/');
        if (!names.has(target)) problems.push(name + ' → ' + match[1]);
      }
    }
  }
  if (problems.length) fail('Thiếu file được tham chiếu:\n  ' + problems.join('\n  '));
}

// ---- Build ----
async function buildCcx(folder, name, host) {
  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
  for (const key of ['id', 'name', 'version', 'main', 'host']) {
    if (!manifest[key]) fail('manifest.json thiếu "' + key + '".');
  }
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) fail('Version trong manifest.json phải dạng x.y.z.');
  const hosts = Array.isArray(manifest.host) ? manifest.host : [manifest.host];
  if (hosts.length !== 1 || hosts[0].app !== host) fail('Gói ' + name + ' phải khai báo đúng host ' + host + '.');
  const paths = await listFiles(folder);
  const entries = await Promise.all(paths.map(path => entry(path, relative(folder, path).split(sep).join('/'))));
  const names = entries.map(item => item.name);
  if (!names.includes(manifest.main)) fail('Không thấy file main "' + manifest.main + '" trong plugin/.');
  const byName = new Map(entries.map(item => [item.name, item.data.toString('utf8')]));
  checkReferences(names, name => byName.get(name));
  // manifest.json first, as Adobe's own packager does.
  entries.sort((a, b) => (a.name === 'manifest.json' ? -1 : b.name === 'manifest.json' ? 1 : a.name.localeCompare(b.name)));
  const ccx = zip(entries);
  await mkdir(distDir, { recursive: true });
  const output = join(distDir, name);
  await writeFile(output, ccx);
  return { output, ccx, manifest, names };
}

async function payloadEntries(version, extra = []) {
  const entries = await Promise.all([...connectorFiles, ...extra].map(name => entry(join(repo, name), 'payload/' + name.split('/').pop())));
  entries.push({ name: 'payload/version.json', data: Buffer.from(JSON.stringify({ version }, null, 2) + '\n'), modified: new Date() });
  const byName = new Map(entries.map(item => [item.name, item.data.toString('utf8')]));
  checkReferences(entries.map(item => item.name), name => byName.get(name));
  return entries;
}

async function buildInstaller(kind, ccx, version) {
  const folder = join(repo, kind);
  const entries = [];
  for (const name of (await readdir(folder)).sort()) {
    if (skipped.test(name) || name === 'install-plugin.ps1') continue; // goes in payload/
    entries.push(await entry(join(folder, name), name));
  }
  if (!entries.some(item => item.name === 'README.txt')) fail(kind + '/README.txt bị thiếu.');
  entries.push({ name: ccxName, data: ccx, modified: new Date() });
  entries.push(...await payloadEntries(version, kind === 'windows' ? ['TTPQ Connector Windows.vbs', 'windows/install-plugin.ps1'] : []));
  const data = zip(entries);
  const name = kind === 'windows' ? windowsZipName : macosZipName;
  const output = join(distDir, name);
  await writeFile(output, data);
  return { kind, name, output, data, count: entries.length };
}

// Notes for this version: the "## x.y.z" section of CHANGELOG.md.
function command(program, args, { allowFail = false, input } = {}) {
  const result = spawnSync(program, args, { cwd: repo, encoding: 'utf8', input, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  if (result.error?.code === 'ENOENT') fail('Chưa cài ' + program + '. Cài bằng: brew install ' + program);
  if (result.status !== 0 && !allowFail) fail(program + ' ' + args[0] + ': ' + (result.stderr || result.stdout).trim());
  return result;
}

// Refuse to publish anything that is not exactly a pushed commit, so the tag matches the files.
function publishChecks(version) {
  if (command('gh', ['auth', 'status'], { allowFail: true }).status !== 0) {
    fail('gh chưa đăng nhập. Chạy: gh auth login --web');
  }
  if (command('git', ['status', '--porcelain']).stdout.trim()) {
    fail('Còn thay đổi chưa commit. Commit và push trước khi phát hành.');
  }
  const head = command('git', ['rev-parse', 'HEAD']).stdout.trim();
  const branch = command('git', ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const remote = command('git', ['ls-remote', 'origin', 'refs/heads/' + branch]).stdout.split(/\s/)[0];
  if (remote !== head) fail('Commit hiện tại chưa được push lên origin/' + branch + '. Chạy: git push');
  const tag = command('git', ['ls-remote', 'origin', 'refs/tags/v' + version]).stdout.split(/\s/)[0];
  if (tag && tag !== head) fail('Tag v' + version + ' trên GitHub trỏ tới commit khác. Tăng version trong plugin/manifest.json.');
  return head;
}

function publish(version, notes, files, head) {
  const tag = 'v' + version;
  const exists = command('gh', ['release', 'view', tag, '--repo', releaseRepo], { allowFail: true }).status === 0;
  if (exists) {
    if (!process.argv.includes('--replace')) fail('Release ' + tag + ' đã có. Thêm --replace để tải lại file, hoặc tăng version.');
    command('gh', ['release', 'upload', tag, ...files, '--repo', releaseRepo, '--clobber']);
    console.log('✓ Đã tải lại ' + files.length + ' file lên release ' + tag);
  } else {
    command('gh', ['release', 'create', tag, ...files, '--repo', releaseRepo, '--target', head,
      '--title', 'TTPQ AI Studio ' + version, '--notes-file', '-', '--latest'], { input: notes || 'TTPQ AI Studio ' + version });
    console.log('✓ Đã tạo release ' + tag + ' và tải lên ' + files.length + ' file');
  }
  console.log('  https://github.com/' + releaseRepo + '/releases/tag/' + tag);
}

async function releaseNotes(version) {
  const text = await readFile(join(repo, 'CHANGELOG.md'), 'utf8').catch(() => '');
  const match = new RegExp('^## \\[?' + version.replace(/\./g, '\\.') + '\\]?[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))', 'm').exec(text);
  return match ? match[1].trim() : '';
}

const size = bytes => (bytes / 1024).toFixed(1) + ' KB';
function printCcx({ output, ccx, manifest, names }) {
  console.log('✓ ' + relative(repo, output) + ' · ' + manifest.name + ' ' + manifest.version + ' · ' + names.length + ' file · ' + size(ccx.length));
}

async function main() {
  const publishing = process.argv.includes('--publish');
  const release = publishing || process.argv.includes('--release');
  const kinds = ['windows', 'macos'].filter(kind => release || process.argv.includes('--' + kind));
  const onlyInDesign = process.argv.includes('--indesign') && !release && !kinds.length;
  const indesign = release || process.argv.includes('--indesign')
    ? await buildCcx(join(repo, 'indesign'), indesignCcxName, 'ID') : null;
  if (indesign) printCcx(indesign);
  if (onlyInDesign) return;
  const photoshop = await buildCcx(pluginDir, ccxName, 'PS');
  printCcx(photoshop);
  const { ccx, manifest } = photoshop;
  const head = publishing ? publishChecks(manifest.version) : null;
  const built = [];
  for (const kind of kinds) {
    const result = await buildInstaller(kind, ccx, manifest.version);
    built.push(result);
    console.log('✓ ' + relative(repo, result.output) + ' · ' + result.count + ' file · ' + size(result.data.length));
  }
  if (release) {
    const notes = await releaseNotes(manifest.version);
    if (!notes) console.warn('! CHANGELOG.md chưa có mục "## ' + manifest.version + '"; release.json sẽ không có ghi chú.');
    const info = {
      version: manifest.version,
      minNode,
      notes,
      url: `https://github.com/${releaseRepo}/releases/tag/v${manifest.version}`,
      assets: Object.fromEntries(built.map(item => [item.kind, {
        name: item.name, size: item.data.length, sha256: createHash('sha256').update(item.data).digest('hex'),
      }])),
      indesign: {
        version: indesign.manifest.version,
        minConnector: indesignMinConnector,
        asset: { name: indesignCcxName, size: indesign.ccx.length, sha256: createHash('sha256').update(indesign.ccx).digest('hex') },
      },
    };
    await writeFile(join(distDir, 'release.json'), JSON.stringify(info, null, 2) + '\n');
    console.log('✓ dist/release.json');
    if (publishing) {
      publish(manifest.version, notes, [...built.map(item => item.output), indesign.output, join(distDir, 'release.json')], head);
    } else console.log('\nPhát hành: tạo release với tag v' + manifest.version + ' tại https://github.com/' + releaseRepo +
      '/releases/new rồi tải lên: ' + [...built.map(item => item.name), indesignCcxName, 'release.json'].join(', ') + '.');
  }
}

try {
  await main();
} catch (error) {
  console.error('✗ ' + error.message);
  process.exitCode = 1;
}
