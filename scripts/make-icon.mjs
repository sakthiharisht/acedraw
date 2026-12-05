// Draws the app icon and saves it as build/icon.png (512 x 512).
// Run with: npx electron scripts/make-icon.mjs
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect x="16" y="16" width="480" height="480" rx="112" fill="#17251d"/>
  <g fill="none" stroke="#f2f6ef" stroke-opacity="0.16" stroke-width="10">
    <rect x="80" y="80" width="352" height="352" rx="6"/>
    <line x1="80" y1="256" x2="432" y2="256"/>
  </g>
  <circle cx="256" cy="256" r="146" fill="#d8e84a"/>
  <g fill="none" stroke="#17251d" stroke-width="15" stroke-linecap="round">
    <path d="M 152 152 Q 236 256 152 360"/>
    <path d="M 360 152 Q 276 256 360 360"/>
  </g>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true },
  });
  win.webContents.setZoomFactor(1);
  await win.loadURL(
    `data:text/html,${encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`)}`,
  );
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  writeFileSync(join(import.meta.dirname, '..', 'build', 'icon.png'), image.resize({ width: 512, height: 512 }).toPNG());
  app.quit();
});
