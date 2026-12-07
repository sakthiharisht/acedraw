/**
 * Voice typing, offline: downloads whisper.cpp (MIT licence) and its small
 * English Whisper model (MIT licence) into vendor/speech, checking each file
 * against a pinned SHA-256. Nothing here is committed; the installer carries
 * vendor/speech, so the clubhouse PC needs no internet.
 *
 * Run once before npm run dist:  npm run speech
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'vendor', 'speech');

const ENGINE = {
  name: 'whisper.cpp b5907, CPU build for 64-bit Windows',
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
  sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
};
const MODEL = {
  name: 'Whisper base.en, 5-bit (60 MB)',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.en-q5_1.bin',
  sha256: '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f',
  file: 'ggml-base.en-q5_1.bin',
};

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function download({ name, url, sha256: expected }, file) {
  if (existsSync(file) && sha256(file) === expected) {
    console.log(`Already have ${name}`);
    return;
  }
  console.log(`Downloading ${name}…`);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      console.log(`  That didn't finish (${error.message}); trying again…`);
    }
  }
  const got = sha256(file);
  if (got !== expected) {
    rmSync(file);
    throw new Error(`${name} isn't the file expected (SHA-256 ${got}), so it was deleted`);
  }
}

mkdirSync(join(out, 'bin'), { recursive: true });
const downloads = join(root, 'vendor', 'downloads');
mkdirSync(downloads, { recursive: true });

await download(MODEL, join(downloads, MODEL.file));
copyFileSync(join(downloads, MODEL.file), join(out, MODEL.file));

const zip = join(downloads, 'whisper-bin-x64.zip');
await download(ENGINE, zip);
// Unpack into its own empty folder, then keep only the command-line tool and the libraries it loads.
const unpacked = join(downloads, 'whisper-bin-x64');
rmSync(unpacked, { recursive: true, force: true });
mkdirSync(unpacked);
// Windows' own tar reads zip files; another tar earlier on the PATH (Git's) would take F: for a remote host.
const tar = process.env.SystemRoot ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
execFileSync(existsSync(tar) ? tar : 'tar', ['-xf', zip, '-C', unpacked]);
const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (entry === 'whisper-cli.exe' || entry.toLowerCase().endsWith('.dll')) files.push(path);
  }
};
walk(unpacked);
if (!files.some((f) => f.endsWith('whisper-cli.exe'))) throw new Error('whisper-cli.exe is missing from the download');
for (const file of files) copyFileSync(file, join(out, 'bin', file.split(/[\\/]/).pop()));
console.log(`Voice typing is ready in ${out}`);
