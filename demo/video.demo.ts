/**
 * Records the DocPilot demo video (under 30s), in the README's feature order:
 * Reveal.js slides → PDF viewer → AI summary & mind map → Quick Prompts.
 *
 *   npm run demo:signin   # once: sign in to Copilot in the demo profile (for the AI scenes)
 *   npm run demo:video    # record + convert
 *
 * Output: demo/output/<name>-demo.mp4, <name> being package.json's displayName in lower case.
 * Its first frame is the cover (LinkedIn and most players use it
 * as the thumbnail). Waits for Copilot are fast-forwarded with a "sped up" badge on screen;
 * make-mp4.mjs then speeds the middle up evenly so the whole video stays under 30s.
 * Without a Copilot sign-in the AI scenes are skipped and the rest is still recorded.
 */
import { type ElectronApplication, type Page, test } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Director } from './director';
import { isCopilotSignedIn, launchDemoVSCode, ROOT } from './profile';

const OUTPUT_DIR = path.join(__dirname, 'output');
const PDF_PATH = path.join(ROOT, 'src/test/fixtures/pdfs/normal.pdf');
const SLIDES_PATH = path.join(__dirname, 'fixtures/docpilot-slides.md');
const FAST = 8; // speed-up factor for AI waits

let app: ElectronApplication | undefined;
let page: Page;

test.setTimeout(10 * 60 * 1000);

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
});

test('DocPilot demo video', async () => {
  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const launched = await launchDemoVSCode(OUTPUT_DIR);
  app = launched.app;
  page = launched.page;
  const d = new Director(page);
  await d.install();
  await d.setMarker('cover');

  // ── Cover (also hides the set-up below; the converter keeps only its first 1.5s) ───────────
  await d.showCard(
    'DocPilot',
    'Slides, PDFs and AI for your documents — without leaving VS Code',
    'Free on the VS Code Marketplace',
    false
  );
  await d.pause(300); // let the icon load
  await d.still(path.join(OUTPUT_DIR, 'cover.png'));
  const withAI = process.env.DEMO_AI !== '0' && (await isCopilotSignedIn(page));
  if (!withAI) console.warn('Copilot is not signed in: skipping the AI scenes (run npm run demo:signin)');
  await page.keyboard.press('Escape'); // e.g. a Copilot welcome dialog
  await d.setPart('sidebar', false);
  await d.setPart('auxiliarybar', false);
  await d.setPart('panel', false);
  // Open the slides' source under the cover, so the first scene starts straight away
  await d.command('File: Open File...');
  await d.fileDialog('Open File', SLIDES_PATH);
  await page.locator('.monaco-editor .view-lines').first().waitFor({ state: 'visible' });
  await d.setMarker('normal');
  await d.hideCard();

  // ── 1. Markdown → Reveal.js slides ────────────────────────────────────────────────────────
  await d.caption('🎞️ Markdown → Reveal.js slides, Mermaid included');
  await d.quick(() => d.command('DocPilot: View as Reveal.js Slides'));
  const slides = await d.webviewFrame();
  await d.fastForward(4, () =>
    slides.locator('.reveal .slides section').first().waitFor({ state: 'visible', timeout: 20000 })
  );
  await d.pause(700);
  const deck = await slides.locator('.reveal').boundingBox();
  if (deck) {
    // Focus the deck (clicking near the top avoids the navigation arrows)
    await d.moveTo(deck.x + deck.width * 0.5, deck.y + deck.height * 0.12);
    await page.mouse.click(deck.x + deck.width * 0.5, deck.y + deck.height * 0.12);
  }
  await page.keyboard.press('ArrowRight');
  await d.pause(700);
  await page.keyboard.press('ArrowRight'); // the Mermaid slide
  await d.pause(1800);
  await d.quick(async () => {
    await d.closeActiveTab(); // Reveal.js has keyboard focus and would take F1 itself
    await d.command('View: Close All Editors');
  });

  // ── 2. PDF viewer ─────────────────────────────────────────────────────────────────────────
  await d.caption('📄 Read PDFs in VS Code — search, snip, inspect');
  await d.quick(async () => {
    await d.command('DocPilot: Open Local PDF');
    await d.fileDialog('Select PDF file to open', PDF_PATH);
  });
  const pdf = await d.webviewFrame();
  await pdf.locator('#page-1 canvas').first().waitFor({ state: 'visible', timeout: 20000 });
  await d.pause(500);
  await d.click(pdf.locator('#toolsDropdown .dropdown-btn'), 200);
  await d.click(pdf.locator('#screenshotBtn'), 200);
  const page1 = await pdf.locator('#page-1').boundingBox();
  if (page1) {
    await d.drag(
      { x: page1.x + page1.width * 0.1, y: page1.y + page1.height * 0.06 },
      { x: page1.x + page1.width * 0.9, y: page1.y + page1.height * 0.3 },
      15
    );
  }
  await pdf.locator('#screenshotModalOverlay').waitFor({ state: 'visible', timeout: 5000 });
  await d.pause(900);
  await d.click(pdf.locator('#screenshotModalClose'), 200);

  // ── 3. AI document analysis ───────────────────────────────────────────────────────────────
  if (withAI) {
    await d.caption('🤖 Summarise the whole PDF with Copilot');
    let mark = await d.chatMark();
    await d.click(pdf.locator('#aiDropdown .dropdown-btn'), 200);
    await d.click(pdf.locator('#summarizeBtn'), 200);
    await d.quick(() => d.widenChat());
    await d.fastForward(FAST, () => d.waitForChatResponse(mark));
    await d.quick(() => d.scrollChatToBottom());
    await d.pause(2000);

    await d.caption('🧠 …or turn it into a mind map');
    const pdfAgain = await d.webviewFrame();
    mark = await d.chatMark();
    await d.click(pdfAgain.locator('#aiDropdown .dropdown-btn'), 200);
    await d.click(pdfAgain.locator('#mindmapBtn'), 200);
    await d.fastForward(FAST, () => d.waitForChatResponse(mark));
    await d.pause(800);
    if (!(await d.showChatDiagram())) console.warn('No rendered mind map found in chat');
    await d.pause(2200);
  }

  // ── 4. Quick Prompts ──────────────────────────────────────────────────────────────────────
  await d.caption('✍️ Quick Prompts: your own AI recipes for any selection');
  await d.quick(() => d.command('View: Close All Editors'));
  // The new mind map is unsaved, so VS Code asks: answer it on screen
  await d.clickDialogButton(/Don['’]t Save/);
  await d.quick(async () => {
    await d.command('File: Open File...');
    await d.fileDialog('Open File', SLIDES_PATH);
    await page.locator('.monaco-editor .view-lines').first().waitFor({ state: 'visible' });
    // Select the sentence with Find. Fill the find box rather than typing: keys pressed before
    // it has focus would go into the editor and leave the file modified
    await page.keyboard.press('Meta+F');
    const findBox = page.locator('.editor-widget.find-widget .find-part textarea').first();
    await findBox.waitFor({ state: 'visible' });
    await findBox.fill('Write slides in plain Markdown and present them in one click.');
    await findBox.press('Enter'); // selects the match
    await findBox.press('Escape'); // closes find, keeps the match selected
    await d.pause(300);
    await d.command('DocPilot: Quick Prompts...');
  });
  await d.pause(500);
  const firstPrompt = page.locator('.quick-input-list .monaco-list-row').first();
  if (withAI) {
    const mark = await d.chatMark();
    await d.click(firstPrompt, 200); // "✨ Make it punchier"
    await d.quick(() => d.widenChat());
    await d.fastForward(FAST, () => d.waitForChatResponse(mark));
    await d.quick(() => d.scrollChatToBottom());
    await d.pause(2000);
  } else {
    await d.pause(1200);
    await page.keyboard.press('Escape');
  }

  // ── End card ──────────────────────────────────────────────────────────────────────────────
  await d.caption(null);
  await d.setMarker('end');
  await d.showCard(
    'Get DocPilot',
    'Reveal.js slides · PDF viewer · AI summaries & mind maps · Quick Prompts',
    'Search “DocPilot” in the VS Code Extensions view'
  );
  await d.still(path.join(OUTPUT_DIR, 'end.png'));
  await d.pause(500);
  await d.setMarker('normal'); // VS Code's shutdown after this is not part of the video
  await d.pause(300);
  const video = page.video();
  await app.close();
  app = undefined;
  if (video) fs.renameSync(await video.path(), path.join(OUTPUT_DIR, 'raw.webm'));
});
