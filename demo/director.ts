/**
 * "Director" helpers for recording marketing videos with Playwright: an on-screen cursor,
 * captions, title/end cards, and human-paced typing. Everything is drawn into VS Code's own
 * DOM, so it ends up in Playwright's recording without any video-editing step.
 */
import type { FrameLocator, Locator, Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

const CURSOR_ID = 'demo-cursor';
const CAPTION_ID = 'demo-caption';
const CARD_ID = 'demo-card';

const BADGE_ID = 'demo-badge';
const MARKER_ID = 'demo-marker';

/**
 * Edit markers. Playwright's video timeline drifts from the wall clock (by seconds over a
 * minute), so edit points are not timed: a small square in the bottom-left corner shows the
 * current state as a colour, make-mp4.mjs reads it frame by frame and then paints it over.
 * Keep these colours in step with MARKERS in make-mp4.mjs.
 */
export const MARKER_COLORS = {
  cover: '#ff0000',
  normal: '#00ff00',
  x2: '#ffff00',
  x4: '#00ffff',
  x8: '#0000ff',
  end: '#ffffff',
} as const;
export type MarkerState = keyof typeof MARKER_COLORS;

export class Director {
  private x = 200;
  private y = 200;
  private marker: MarkerState = 'normal';

  constructor(private readonly page: Page) {}

  pause(ms: number): Promise<void> {
    return this.page.waitForTimeout(ms);
  }

  /** Screenshot the window without the edit marker, e.g. a card to use as a still in the video. */
  async still(file: string): Promise<void> {
    const toggle = (display: string) =>
      this.page.evaluate(
        ({ id, display }) => {
          const el = document.getElementById(id);
          if (el) el.style.display = display;
        },
        { id: MARKER_ID, display }
      );
    await toggle('none');
    await this.page.screenshot({ path: file });
    await toggle('block');
  }

  /** Set the edit marker; returns the previous state. */
  async setMarker(state: MarkerState): Promise<MarkerState> {
    const previous = this.marker;
    this.marker = state;
    await this.page.evaluate(
      ({ id, color }) => {
        let el = document.getElementById(id);
        if (!el) {
          el = document.createElement('div');
          el.id = id;
          Object.assign(el.style, {
            position: 'fixed',
            left: '0',
            bottom: '0',
            width: '10px',
            height: '10px',
            zIndex: '2147483647',
            pointerEvents: 'none',
          });
        }
        el.style.background = color;
        // Re-append so it stays above a card added later with the same z-index
        document.body.appendChild(el);
      },
      { id: MARKER_ID, color: MARKER_COLORS[state] }
    );
    return previous;
  }

  /**
   * Run a slow wait (e.g. an AI response) and mark it for fast-forward in the final video,
   * with a "sped up" badge on screen so viewers aren't misled about the real speed.
   */
  async fastForward<T>(speed: 2 | 4 | 8, wait: () => Promise<T>, badge = true): Promise<T> {
    await this.page.evaluate(({ id, badge }) => {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        Object.assign(el.style, {
          position: 'fixed',
          top: '64px',
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '6px 14px',
          borderRadius: '999px',
          background: 'rgba(255, 196, 0, 0.92)',
          color: '#111',
          font: '700 16px -apple-system, BlinkMacSystemFont, sans-serif',
          zIndex: '2147483645',
          pointerEvents: 'none',
        });
        document.body.appendChild(el);
      }
      el.textContent = '⏩ sped up';
      el.style.display = badge ? 'block' : 'none';
    }, { id: BADGE_ID, badge });
    const previous = await this.setMarker(`x${speed}`);
    try {
      return await wait();
    } finally {
      await this.setMarker(previous);
      await this.page.evaluate((id) => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      }, BADGE_ID);
    }
  }

  /** Play UI busywork (typing commands, opening files) at 2x, without the badge. */
  quick<T>(work: () => Promise<T>): Promise<T> {
    return this.fastForward(2, work, false);
  }

  /** Drag the chat panel's edge so the chat takes this share of the window width. */
  async widenChat(share = 0.55): Promise<void> {
    const aux = this.page.locator('.monaco-workbench .part.auxiliarybar').first();
    await aux.waitFor({ state: 'visible', timeout: 15000 });
    const box = await aux.boundingBox();
    const viewport = this.page.viewportSize() ?? { width: 1440, height: 810 };
    if (!box) return;
    const targetX = viewport.width * (1 - share);
    if (box.x <= targetX + 20) return;
    const y = box.y + box.height / 2;
    await this.page.mouse.move(box.x - 2, y);
    await this.page.mouse.down();
    await this.page.mouse.move(targetX, y, { steps: 15 });
    await this.page.mouse.up();
    await this.pause(400);
  }

  /** Scroll the newest chat response's rendered diagram (if any) into view. */
  async showChatDiagram(): Promise<boolean> {
    const last = this.page.locator('.interactive-item-container.interactive-response').last();
    const diagram = last.locator('iframe, .webview').first();
    if (!(await diagram.count())) return false;
    await diagram.scrollIntoViewIfNeeded();
    const box = await diagram.boundingBox();
    if (box) await this.moveTo(box.x + box.width / 2, box.y + box.height / 2);
    return true;
  }

  /** Click a button in VS Code's in-window dialog (window.dialogStyle: custom), if one is open. */
  async clickDialogButton(label: RegExp): Promise<void> {
    const button = this.page.locator('.monaco-dialog-box .monaco-button', { hasText: label });
    try {
      await button.first().waitFor({ state: 'visible', timeout: 6000 });
    } catch {
      console.warn(`No dialog button matching ${label}`);
      return;
    }
    await this.pause(700); // let viewers see the question
    await this.click(button.first(), 400);
  }

  /** Show or hide a workbench part with its toggle shortcut, only if it isn't already in that state. */
  async setPart(part: 'sidebar' | 'auxiliarybar' | 'panel', visible: boolean): Promise<void> {
    const shortcut = { sidebar: 'Meta+B', auxiliarybar: 'Meta+Alt+B', panel: 'Meta+J' }[part];
    const el = this.page.locator(`.monaco-workbench .part.${part}`).first();
    const isVisible = (await el.count()) > 0 && (await el.isVisible());
    if (isVisible !== visible) {
      await this.page.keyboard.press(shortcut);
      await this.pause(300);
    }
  }

  /** Wait until the latest chat response stops changing (Copilot finished streaming). */
  /**
   * Snapshot of the chat before sending a request. The chat list is virtualised (only visible
   * items are in the DOM), so a new answer is detected by the last response's text changing,
   * not by counting responses.
   */
  async chatMark(): Promise<string> {
    const last = this.page.locator('.interactive-item-container.interactive-response').last();
    return (await last.count()) ? await last.innerText().catch(() => '') : '';
  }

  /** Wait until a new chat answer (different from the chatMark() snapshot) has finished streaming. */
  async waitForChatResponse(mark: string, timeoutMs = 180000): Promise<void> {
    const last = this.page.locator('.interactive-item-container.interactive-response').last();
    const deadline = Date.now() + timeoutMs;
    let previous = mark;
    let stableSince = Date.now();
    let started = false;
    while (Date.now() < deadline) {
      const text = (await last.count()) ? await last.innerText().catch(() => '') : '';
      if (!started && text && text !== mark) started = true;
      if (text !== previous) {
        previous = text;
        stableSince = Date.now();
      } else if (started && text.length > 40 && Date.now() - stableSince > 3000) {
        return;
      }
      await this.pause(300);
    }
    throw new Error(started ? 'Chat response did not finish in time' : 'No chat response appeared');
  }

  /** Scroll the chat view to its end, so the finished answer is on screen. */
  async scrollChatToBottom(): Promise<void> {
    const list = this.page.locator('.interactive-session .interactive-list').first();
    if (await list.count()) {
      const box = await list.boundingBox();
      if (box) {
        await this.moveTo(box.x + box.width / 2, box.y + box.height / 2);
        for (let i = 0; i < 10; i++) {
          await this.page.mouse.wheel(0, 250);
          await this.pause(80);
        }
      }
    }
  }

  /** Inject the cursor and caption elements. Call once, after the workbench is ready. */
  async install(): Promise<void> {
    await this.page.evaluate(
      ({ cursorId, captionId }) => {
        const cursor = document.createElement('div');
        cursor.id = cursorId;
        Object.assign(cursor.style, {
          position: 'fixed',
          left: '200px',
          top: '200px',
          width: '26px',
          height: '26px',
          marginLeft: '-13px',
          marginTop: '-13px',
          borderRadius: '50%',
          background: 'rgba(255, 196, 0, 0.35)',
          border: '2px solid rgba(255, 196, 0, 0.95)',
          boxShadow: '0 0 12px rgba(255, 196, 0, 0.6)',
          pointerEvents: 'none',
          zIndex: '2147483646',
          transition: 'left 600ms ease-in-out, top 600ms ease-in-out, transform 150ms ease-out',
        });
        document.body.appendChild(cursor);

        const caption = document.createElement('div');
        caption.id = captionId;
        Object.assign(caption.style, {
          position: 'fixed',
          left: '50%',
          bottom: '56px',
          transform: 'translateX(-50%) translateY(20px)',
          padding: '14px 28px',
          borderRadius: '14px',
          background: 'rgba(17, 17, 27, 0.88)',
          color: '#fff',
          font: '600 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          letterSpacing: '0.2px',
          boxShadow: '0 10px 40px rgba(0,0,0,0.45)',
          border: '1px solid rgba(255,255,255,0.12)',
          opacity: '0',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
          zIndex: '2147483645',
          transition: 'opacity 350ms ease, transform 350ms ease',
        });
        document.body.appendChild(caption);
      },
      { cursorId: CURSOR_ID, captionId: CAPTION_ID }
    );
  }

  /** Show a caption at the bottom of the screen; pass null to hide it. */
  async caption(text: string | null): Promise<void> {
    await this.page.evaluate(
      ({ id, text }) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (text === null) {
          el.style.opacity = '0';
          el.style.transform = 'translateX(-50%) translateY(20px)';
          return;
        }
        el.textContent = text;
        el.style.opacity = '1';
        el.style.transform = 'translateX(-50%) translateY(0)';
      },
      { id: CAPTION_ID, text }
    );
    await this.pause(400);
  }

  /** Full-screen card (title or call to action). Stays until hideCard(). */
  async showCard(title: string, subtitle: string, footer: string, fade = true): Promise<void> {
    const iconPath = path.resolve(__dirname, '../resources/docpilot-icon.png');
    const icon = `data:image/png;base64,${fs.readFileSync(iconPath).toString('base64')}`;
    await this.page.evaluate(
      ({ id, title, subtitle, footer, icon, fade }) => {
        document.getElementById(id)?.remove();
        const card = document.createElement('div');
        card.id = id;
        Object.assign(card.style, {
          position: 'fixed',
          inset: '0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '18px',
          background: 'radial-gradient(circle at 30% 20%, #2b2d6e 0%, #14152b 55%, #0b0b16 100%)',
          color: '#fff',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          zIndex: '2147483647',
          pointerEvents: 'none', // set-up clicks happen behind the cover
          opacity: fade ? '0' : '1',
          transition: 'opacity 500ms ease',
        });
        const img = document.createElement('img');
        img.src = icon;
        Object.assign(img.style, { width: '140px', height: '140px', borderRadius: '28px' });
        const h = document.createElement('div');
        h.textContent = title;
        Object.assign(h.style, { fontWeight: '800', fontSize: '64px' });
        const s = document.createElement('div');
        s.textContent = subtitle;
        Object.assign(s.style, { fontSize: '30px', opacity: '0.9', textAlign: 'center', maxWidth: '1100px' });
        const f = document.createElement('div');
        f.textContent = footer;
        Object.assign(f.style, {
          marginTop: '22px',
          fontSize: '22px',
          padding: '10px 22px',
          borderRadius: '999px',
          background: 'rgba(255, 196, 0, 0.16)',
          border: '1px solid rgba(255, 196, 0, 0.6)',
          color: '#ffd666',
        });
        card.append(img, h, s, f);
        document.body.appendChild(card);
        // Keep the edit marker on top of the card
        const marker = document.getElementById('demo-marker');
        if (marker) document.body.appendChild(marker);
        // Next frame, so the transition runs
        requestAnimationFrame(() => {
          card.style.opacity = '1';
        });
      },
      { id: CARD_ID, title, subtitle, footer, icon, fade }
    );
    await this.pause(fade ? 600 : 50);
  }

  async hideCard(): Promise<void> {
    await this.page.evaluate((id) => {
      const card = document.getElementById(id);
      if (!card) return;
      card.style.opacity = '0';
      setTimeout(() => card.remove(), 600);
    }, CARD_ID);
    await this.pause(650);
  }

  /** Glide the visible cursor (and the real mouse) to a point. */
  async moveTo(x: number, y: number): Promise<void> {
    await this.page.evaluate(
      ({ id, x, y }) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
      },
      { id: CURSOR_ID, x, y }
    );
    await this.page.mouse.move(x, y, { steps: 12 });
    this.x = x;
    this.y = y;
    await this.pause(650);
  }

  private async pulse(): Promise<void> {
    await this.page.evaluate((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.style.transform = 'scale(0.6)';
      setTimeout(() => {
        el.style.transform = 'scale(1)';
      }, 160);
    }, CURSOR_ID);
  }

  /** Move to the centre of an element (in any frame) and click it. */
  async click(target: Locator, settleMs = 500): Promise<void> {
    await target.waitFor({ state: 'visible', timeout: 15000 });
    const box = await target.boundingBox();
    if (!box) throw new Error('Element has no bounding box');
    await this.moveTo(box.x + box.width / 2, box.y + box.height / 2);
    await this.pulse();
    await target.click();
    await this.pause(settleMs);
  }

  /** Drag with the visible cursor following the mouse, e.g. for a screenshot selection. */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 40): Promise<void> {
    await this.moveTo(from.x, from.y);
    await this.page.mouse.down();
    await this.page.evaluate((id) => {
      const el = document.getElementById(id);
      if (el) el.style.transition = 'transform 150ms ease-out';
    }, CURSOR_ID);
    for (let i = 1; i <= steps; i++) {
      const x = from.x + ((to.x - from.x) * i) / steps;
      const y = from.y + ((to.y - from.y) * i) / steps;
      await this.page.mouse.move(x, y);
      await this.page.evaluate(
        ({ id, x, y }) => {
          const el = document.getElementById(id);
          if (!el) return;
          el.style.left = `${x}px`;
          el.style.top = `${y}px`;
        },
        { id: CURSOR_ID, x, y }
      );
      await this.pause(25);
    }
    await this.page.mouse.up();
    await this.page.evaluate((id) => {
      const el = document.getElementById(id);
      if (el) el.style.transition = 'left 600ms ease-in-out, top 600ms ease-in-out, transform 150ms ease-out';
    }, CURSOR_ID);
    this.x = to.x;
    this.y = to.y;
  }

  /** Type like a person into the focused element. */
  async type(text: string, delay = 70): Promise<void> {
    await this.page.keyboard.type(text, { delay });
  }

  /** Command palette, typed at human speed, then the exact row is clicked. */
  async command(label: string): Promise<void> {
    await this.page.keyboard.press('F1');
    const input = this.page.locator('.quick-input-widget .quick-input-box input');
    await input.waitFor({ state: 'visible' });
    await this.pause(250);
    // Keep the '>' prefix: without it the palette switches to file search
    await this.type(label, 35);
    await this.pause(500);
    const exact = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    const row = this.page.locator('.quick-input-list .monaco-list-row', {
      has: this.page.locator('.label-name', { hasText: exact }),
    });
    await this.click(row.first(), 300);
  }

  /** Close the active editor with its tab's × button: works even when a webview holds keyboard focus. */
  async closeActiveTab(): Promise<void> {
    const tab = this.page.locator('.tabs-container .tab.active').first();
    await tab.hover();
    await this.click(tab.locator('.tab-actions .action-label').first(), 400);
  }

  /** VS Code's simple file dialog (files.simpleDialog.enable), path filled then accepted. */
  async fileDialog(title: string, filePath: string): Promise<void> {
    const dialog = this.page.locator('.quick-input-widget', {
      has: this.page.locator('.quick-input-title', { hasText: title }),
    });
    const input = dialog.locator('.quick-input-box input');
    await input.waitFor({ state: 'visible', timeout: 10000 });
    await input.fill(filePath);
    await this.pause(700);
    await input.press('Enter');
  }

  /** The PDF viewer's inner frame: webview iframe -> #active-frame. */
  async webviewFrame(): Promise<FrameLocator> {
    const outer = this.page.locator('iframe[src*="vscode-webview"]').last();
    await outer.waitFor({ state: 'visible', timeout: 15000 });
    const inner = outer.contentFrame().locator('#active-frame');
    await inner.waitFor({ state: 'visible', timeout: 15000 });
    return inner.contentFrame();
  }
}
