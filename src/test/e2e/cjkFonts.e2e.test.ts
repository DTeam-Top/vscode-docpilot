import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { openPdf, setupTest } from './e2eSetup';

/**
 * Regression test for issue #15: CJK characters missing from some PDFs.
 *
 * The fixture uses STSong-Light (Adobe-GB1, UniGB-UCS2-H encoding) WITHOUT an embedded
 * font program. PDF.js can only decode such text when `cMapUrl`/`cMapPacked` are passed to
 * getDocument; otherwise font translation fails and the glyphs are silently dropped from
 * both the canvas and the text content. The page contains nothing but this CJK string.
 */
const CJK_PDF_PATH = path.resolve(__dirname, '../fixtures/pdfs/cjk-nonembedded-font.pdf');
const EXPECTED_TEXT = '中文字符显示测试';

let electronApp: ElectronApplication;
let vscodeWindow: Page;
let tempDir: string;

test.beforeAll(async () => {
  const { electronApp: app, vscodeWindow: window } = await setupTest();
  electronApp = app;
  vscodeWindow = window;
});

test.afterAll(async () => {
  await electronApp?.close();
  if (tempDir) {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('renders and extracts CJK text that uses a non-embedded CID font', async () => {
  tempDir = await fs.mkdtemp(path.join(__dirname, 'e2e-cjk-'));

  const { pdfFrame } = await openPdf(vscodeWindow, CJK_PDF_PATH);

  // 1. Glyphs are drawn: the page holds only the CJK string, so a canvas with no dark
  //    pixels means the font failed to load and the characters were dropped.
  const canvas = pdfFrame.locator('#page-1 canvas');
  await expect(canvas).toBeVisible({ timeout: 15000 });
  await expect
    .poll(
      () =>
        canvas.evaluate((el: HTMLCanvasElement) => {
          const ctx = el.getContext('2d');
          if (!ctx || el.width === 0 || el.height === 0) return 0;
          const { data } = ctx.getImageData(0, 0, el.width, el.height);
          let inked = 0;
          for (let i = 0; i < data.length; i += 4) {
            const luminance = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (data[i + 3] > 128 && luminance < 128) inked++;
          }
          return inked;
        }),
      { timeout: 15000, message: 'CJK glyphs should be drawn on the page canvas' }
    )
    .toBeGreaterThan(100);

  // 2. Text is decoded: extract text (same flow as extraction.e2e.test.ts). Without CMaps
  //    getTextContent returns an empty string for these characters.
  const toolsDropdown = pdfFrame.locator('#toolsDropdown');
  await toolsDropdown.locator('.dropdown-btn').click();
  await pdfFrame.locator('#exportBtn').click();
  await expect(pdfFrame.locator('#extractionOverlay')).toBeVisible();

  await pdfFrame.locator('#type-text').check();

  await pdfFrame.locator('.folder-browse-btn').click();
  await vscodeWindow.waitForTimeout(1000);

  // Simulate the extension's folderSelected response (the native folder dialog can't be automated)
  await pdfFrame.locator('body').evaluate((_, folderPath: string) => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'folderSelected', data: { folderPath } },
        origin: 'vscode-webview://localhost',
      })
    );
  }, tempDir);
  await expect(pdfFrame.locator('#folderPath')).toHaveValue(tempDir);

  const startExtractionBtn = pdfFrame.locator('#startExtractionBtn');
  await expect(startExtractionBtn).toBeEnabled();
  await startExtractionBtn.click();

  // Wait for the extraction summary to appear
  let summaryPath = '';
  await expect
    .poll(
      async () => {
        const dirs = (await fs.readdir(tempDir)).filter((d) =>
          d.startsWith('cjk-nonembedded-font_extracted_')
        );
        if (dirs.length === 0) return false;
        summaryPath = path.join(tempDir, dirs[0], 'extraction_summary.json');
        return fs
          .access(summaryPath)
          .then(() => true)
          .catch(() => false);
      },
      { timeout: 20000, message: 'extraction summary should be written' }
    )
    .toBe(true);

  const summary = JSON.parse(await fs.readFile(summaryPath, 'utf-8'));
  expect(summary.results.text.files).toHaveLength(1);

  const textFile: string = summary.results.text.files[0];
  const textFilePath = path.isAbsolute(textFile)
    ? textFile
    : path.join(path.dirname(summaryPath), textFile);
  const extractedText = (await fs.readFile(textFilePath, 'utf-8')).replace(/\s/g, '');

  expect(extractedText).toContain(EXPECTED_TEXT);
});
