// Gathers what the club PC needs into one folder, to carry over on a USB stick
// (the clubhouse has no internet): the AceDraw installer, the AI assistant's
// model as Ollama keeps it, and a READ-ME-FIRST.txt with the steps.
//
//   npm run kit -- <folder> [--logo <file>] [--ollama <OllamaSetup.exe>] [--model qwen3.5:4b]
//
// Run npm run dist first. Copying again skips files already there at the right size.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const logo = option('logo');
const ollamaSetup = option('ollama');
// The assistant's model, as in src/main/ai/assistant.ts.
const model = option('model') ?? 'qwen3.5:4b';
const target = args[0];
if (!target) {
  console.error('Usage: npm run kit -- <folder> [--logo <file>] [--ollama <OllamaSetup.exe>] [--model qwen3.5:4b]');
  process.exit(1);
}
const kit = resolve(target);
mkdirSync(kit, { recursive: true });

let copied = 0;
function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to) && statSync(to).size === statSync(from).size) return;
  copyFileSync(from, to);
  copied += statSync(to).size;
}
const gb = (bytes) => `${(bytes / 2 ** 30).toFixed(1)} GB`;

// 1. The installer, with voice typing inside it.
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const installerName = `AceDraw-Setup-${version}.exe`;
const installer = new URL(`../release/${installerName}`, import.meta.url);
if (!existsSync(installer)) {
  console.error(`No release/${installerName}: run npm run dist first.`);
  process.exit(1);
}
copy(installer, join(kit, installerName));
console.log(`Installer: ${installerName}`);

// 2. Ollama's installer, if given (from ollama.com/download/windows).
let ollamaName = null;
if (ollamaSetup) {
  ollamaName = basename(ollamaSetup);
  copy(ollamaSetup, join(kit, ollamaName));
  console.log(`Ollama installer: ${ollamaName}`);
}

// 3. The model, laid out as in Ollama's models folder so it can be copied straight in.
const models = process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models');
const [name, tag = 'latest'] = model.split(':');
const manifestPath = join('manifests', 'registry.ollama.ai', 'library', name, tag);
if (!existsSync(join(models, manifestPath))) {
  console.error(`Ollama doesn't have ${model} on this PC (looked in ${models}).`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(models, manifestPath), 'utf8'));
let modelBytes = 0;
for (const { digest, size } of [manifest.config, ...manifest.layers]) {
  const blob = join('blobs', digest.replace(':', '-'));
  if (!existsSync(join(models, blob))) {
    console.error(`${model} is missing part of itself (${blob}): download it again with ollama pull ${model}.`);
    process.exit(1);
  }
  if (statSync(join(models, blob)).size !== size) {
    console.error(`${blob} isn't the size ${model} expects: download it again with ollama pull ${model}.`);
    process.exit(1);
  }
  copy(join(models, blob), join(kit, 'ollama', 'models', blob));
  modelBytes += size;
}
copy(join(models, manifestPath), join(kit, 'ollama', 'models', manifestPath));
console.log(`AI model: ${model}, ${gb(modelBytes)}`);

// 4. The club's logo, if given.
let logoName = null;
if (logo) {
  logoName = `club-logo${extname(logo)}`;
  copy(logo, join(kit, logoName));
  console.log(`Logo: ${logoName}`);
}

// 5. Who wrote what, and on what terms.
for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.txt']) copy(new URL(`../${file}`, import.meta.url), join(kit, file === 'LICENSE' ? 'LICENSE.txt' : file));

// 6. The steps, for the club PC.
writeFileSync(
  join(kit, 'READ-ME-FIRST.txt'),
  `Setting up AceDraw on the club PC
=================================

Everything here works without the internet. Do it all signed in to the
Windows account the desk uses: AceDraw and Ollama install for that user.
AceDraw needs 64-bit Windows 10 or 11.

1. AceDraw
   Run ${installerName}.
   Windows SmartScreen will warn, as the installer isn't signed yet:
   choose "More info", then "Run anyway".

2. Ollama (for the AI assistant; skip 2 and 3 to go without it)
   ${ollamaName ? `Run ${ollamaName}.` : 'Run OllamaSetup.exe (download it from ollama.com/download/windows\n   on a PC with internet first, and put it on this stick).'}
   When it's installed, quit it: right-click the llama icon by the clock,
   then Quit Ollama.

3. The AI model
   Open File Explorer, type  %USERPROFILE%\\.ollama  in the address bar
   and press Enter. (No such folder? Make a folder called .ollama in
   C:\\Users\\<your name>.)
   Open the "ollama" folder on this stick and copy the "models" folder in
   it into .ollama. If Windows asks about folders with the same name,
   say yes to merging them. It's ${gb(modelBytes)}, so it takes a few minutes.

4. Open AceDraw and go to Settings
   - Club name${logoName ? ` and club logo (choose ${logoName} from this stick)` : ' and club logo'}.
   - Courts: 1 to 4 synthetic, 5 and 6 hard is already set.
   - Kinds of session, their days and times.
   - Screens: plug the TV and the outdoor screen in by cable and press
     Windows+P, then Extend. Check which end court 1 is on the outdoor map.
   - AI assistant: AceDraw starts Ollama itself. It should say
     "Ready, using ${model}". On a PC with under 16 GB of memory it starts
     switched off; switch it on to try it.
   - Voice typing comes with AceDraw: plug in a microphone.
   - Set an organiser PIN. AceDraw then shows a recovery code, once:
     write it down and keep it away from the desk, such as with the club
     secretary. "Forgot the PIN?" on the PIN screen takes it.

5. Players
   The club PC starts with an empty list. Members sign themselves up at
   check-in on their first visit. To save a queue on the first night, share
   the sign-up page for phones beforehand: members answer the questions at
   home, then at check-in tap "Have a sign-up code?" and type their name
   and code.

Updating later: run a newer AceDraw-Setup over the top. The club's
players and settings stay where they are.

Forgotten PIN, and the recovery code lost too
   1. Close AceDraw.
   2. Open File Explorer, type  %APPDATA%\\AceDraw  in the address bar and
      press Enter.
   3. Make a new text file there called  reset-organiser-pin.txt
      (right-click, New, Text Document). It can be empty.
   4. Start AceDraw. The PIN is cleared and the file is deleted.
   5. Go to Settings and set a new PIN straight away, and write down its
      new recovery code.
`,
);
console.log(`\nKit ready in ${kit} (${gb(copied)} copied this time). Copy the whole folder onto the USB stick.`);
