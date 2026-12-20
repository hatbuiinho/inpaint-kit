// Panel "Chép ảnh": the panel sends raw pixels (UXP can neither encode PNG nor put an image on
// the clipboard), the Connector encodes a PNG and hands it to the system clipboard.
import { spawn } from 'node:child_process';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const maxSide = 8192;

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function encodePng(pixels, width, height, components) {
  const stride = width * components;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (stride + 1)] = 0; // filter: none
    pixels.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = components === 4 ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } });
    let errors = '';
    child.stderr.on('data', data => { errors = (errors + data).slice(-2000); });
    const timer = setTimeout(() => child.kill(), 60_000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(errors.trim().split('\n').pop() || 'mã thoát ' + code));
    });
  });
}

// Windows offers the PNG (keeps transparency; browsers and chat apps read it) and a
// bitmap for older programs. The path travels in an environment variable, not quoted.
const windowsScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$bytes = [IO.File]::ReadAllBytes($env:TTPQ_CLIPBOARD_PNG)
$stream = New-Object IO.MemoryStream(,$bytes)
$image = [Drawing.Image]::FromStream($stream)
$data = New-Object Windows.Forms.DataObject
$data.SetData('PNG', $false, $stream)
$data.SetImage($image)
[Windows.Forms.Clipboard]::SetDataObject($data, $true, 5, 200)
`;

async function setClipboard(path) {
  if (process.platform === 'darwin') {
    const script = 'set the clipboard to (read (POSIX file (system attribute "TTPQ_CLIPBOARD_PNG")) as «class PNGf»)';
    await run('/usr/bin/osascript', ['-e', script], { TTPQ_CLIPBOARD_PNG: path });
  } else if (process.platform === 'win32') {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand',
      Buffer.from(windowsScript, 'utf16le').toString('base64')], { TTPQ_CLIPBOARD_PNG: path });
  } else {
    throw new Error('Chép ảnh vào clipboard mới hỗ trợ macOS và Windows.');
  }
}

export async function copyImage(payload, directory) {
  const { width, height, components } = payload ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > maxSide || height > maxSide || (components !== 3 && components !== 4)) {
    throw new Error('Ảnh cần chép không hợp lệ.');
  }
  const source = join(directory, 'pixels.raw');
  const info = await stat(source);
  if (!info.isFile() || info.size !== width * height * components) throw new Error('Dữ liệu ảnh cần chép không đủ.');
  const png = encodePng(await readFile(source), width, height, components);
  const path = join(directory, 'clipboard.png');
  await writeFile(path, png, { mode: 0o600 });
  try {
    await setClipboard(path);
  } finally {
    await rm(path, { force: true });
    await rm(source, { force: true });
  }
  return { copied: true, width, height, bytes: png.length };
}
