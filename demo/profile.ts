/**
 * The demo's own VS Code profile: a clean look, no personal extensions, and a Copilot sign-in
 * that persists between runs (sign in once with `npm run demo:signin`).
 */
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

export const ROOT = path.resolve(__dirname, '..');
const TEST_ROOT = path.join(ROOT, '.vscode-test');
const USER_DATA_DIR = path.join(TEST_ROOT, 'demo-user-data');
const EXTENSIONS_DIR = path.join(TEST_ROOT, 'demo-extensions');

// Window content size (logical px). The recording is scaled to 1920x1080 from the Retina
// framebuffer, so 1440x810 keeps the UI large enough to read on a phone.
export const WIDTH = 1440;
export const HEIGHT = 810;

const DEMO_SETTINGS = {
  'files.simpleDialog.enable': true,
  'window.restoreWindows': 'none',
  'files.hotExit': 'off', // no untitled files restored from the last run
  'window.dialogStyle': 'custom', // in-window dialogs, which Playwright can click (native ones it can't)
  'workbench.colorTheme': 'Default Dark Modern',
  'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'workbench.layoutControl.enabled': false,
  'chat.commandCenter.enabled': false,
  'window.commandCenter': false,
  'editor.fontSize': 17,
  'editor.lineHeight': 26,
  'editor.minimap.enabled': false,
  'editor.wordWrap': 'on',
  'breadcrumbs.enabled': false,
  'chat.editor.fontSize': 15,
  'chat.fontSize': 15,
  'extensions.ignoreRecommendations': true,
  'update.mode': 'none',
  'telemetry.telemetryLevel': 'off',
  'git.enabled': false,
  'docpilot.reveal.theme': 'black',
  'docpilot.reveal.transition': 'slide',
  'docpilot.quickPrompts': [
    { name: '✨ Make it punchier', prompt: 'Rewrite this as one punchy marketing line:\n\n{selectedText}' },
    { name: '🌍 Translate to Chinese', prompt: 'Translate to Chinese:\n\n{selectedText}' },
    { name: '🧒 Explain like I am five', prompt: 'Explain simply:\n\n{selectedText}' },
  ],
};

/** Use a VS Code build that is already downloaded, so the demo never fetches a new one. */
async function vscodeExecutable(): Promise<string> {
  const builds = fs.existsSync(TEST_ROOT)
    ? fs
        .readdirSync(TEST_ROOT)
        .map((name) => /^vscode-.+-(\d+\.\d+\.\d+)$/.exec(name)?.[1])
        .filter((v): v is string => Boolean(v))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    : [];
  return downloadAndUnzipVSCode(process.env.DEMO_VSCODE_VERSION ?? builds.at(-1));
}

/** Rewrites the settings each run; keeps the rest of the profile (Copilot sign-in, DocPilot cache). */
function prepareProfile(): void {
  fs.mkdirSync(path.join(USER_DATA_DIR, 'User'), { recursive: true });
  fs.writeFileSync(path.join(USER_DATA_DIR, 'User', 'settings.json'), JSON.stringify(DEMO_SETTINGS, null, 2));
  fs.mkdirSync(EXTENSIONS_DIR, { recursive: true });
}

export async function launchDemoVSCode(recordVideoDir?: string): Promise<{
  app: ElectronApplication;
  page: Page;
  recordingStart: number;
}> {
  prepareProfile();
  const app = await electron.launch({
    executablePath: await vscodeExecutable(),
    args: [
      `--extensionDevelopmentPath=${ROOT}`,
      `--user-data-dir=${USER_DATA_DIR}`,
      `--extensions-dir=${EXTENSIONS_DIR}`,
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-telemetry',
      '--new-window',
    ],
    // Not 'test': DocPilot skips sending Quick Prompts to Chat in test mode
    env: { ...process.env, NODE_ENV: 'production' },
    ...(recordVideoDir && { recordVideo: { dir: recordVideoDir, size: { width: 1920, height: 1080 } } }),
    timeout: 60000,
  });
  const page = await app.firstWindow();
  const recordingStart = Date.now();
  await app.evaluate(
    ({ BrowserWindow }, { w, h }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(w, h);
      win.center();
    },
    { w: WIDTH, h: HEIGHT }
  );
  await page.waitForSelector('.monaco-workbench', { timeout: 30000 });
  return { app, page, recordingStart };
}

/** True when the title bar no longer offers "Sign In", i.e. Copilot is signed in. */
export async function isCopilotSignedIn(page: Page): Promise<boolean> {
  await page.waitForTimeout(4000); // the accounts state settles a few seconds after start
  const titlebar = await page.locator('.part.titlebar').innerText().catch(() => '');
  return !/\bSign In\b/i.test(titlebar);
}
