// Reading the streamed pixels. The desktop is a <canvas> with no DOM, so "is this text on
// screen?" and "where is this button?" are answered by OCR of a screenshot.
//
// OCR is DETERMINISTIC: it's a pure function of the pixels — the same frame gives the same
// answer every run. But it is *brittle* (a new theme/font/wallpaper may need the test
// adjusted, and two frames of the same desktop can read differently) and *timing-sensitive*
// (don't read mid-paint) — the callers handle both by polling the assertion until it holds.

import { createWorker, PSM, type Worker } from "tesseract.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Word {
  text: string;
  confidence: number;
  box: Box;
}

// The subset of tesseract's OCR result we actually read. Its published types don't match the
// `{ blocks: true }` runtime shape, so we assert this minimal shape once at the boundary and stay
// type-safe after.
interface OcrBBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface OcrWord {
  text?: string;
  confidence?: number;
  bbox?: OcrBBox;
}
interface OcrData {
  words?: OcrWord[];
  blocks?: { paragraphs?: { lines?: { words?: OcrWord[] }[] }[] }[];
}

// Cache tesseract's language data in a temp dir (downloaded once), never in the repo.
const CACHE = join(tmpdir(), "elsedesk-e2e-tesseract");
let worker: Promise<Worker> | null = null;
// Sparse-text mode: find each bit of text on its own. The default mode reads the screen as one
// block of lines, like a book page — it sometimes glues the File System icon and its label into
// one "line" and reads the pair as junk, missing a plainly visible label.
const ocr = () =>
  (worker ??= createWorker("eng", 1, { cachePath: CACHE }).then(async (w) => {
    await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return w;
  }));

export class Screen {
  constructor(private page: Page) {}

  async shot(clip?: Box): Promise<Buffer> {
    return this.page.screenshot(
      clip ? { clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h } } : {},
    );
  }

  /** Every word tesseract sees, each with its box in screenshot (page) coordinates. */
  async words(clip?: Box): Promise<Word[]> {
    const { data } = (await (
      await ocr()
    ).recognize(await this.shot(clip), {}, { blocks: true })) as unknown as { data: OcrData };
    const ox = clip?.x ?? 0,
      oy = clip?.y ?? 0;
    const out: Word[] = [];
    const add = (w: OcrWord) => {
      if (!w.bbox) return;
      out.push({
        text: w.text ?? "",
        confidence: w.confidence ?? 0,
        box: {
          x: ox + w.bbox.x0,
          y: oy + w.bbox.y0,
          w: w.bbox.x1 - w.bbox.x0,
          h: w.bbox.y1 - w.bbox.y0,
        },
      });
    };
    if (Array.isArray(data.words) && data.words.length) data.words.forEach(add);
    else
      for (const b of data.blocks ?? [])
        for (const p of b.paragraphs ?? [])
          for (const l of p.lines ?? []) (l.words ?? []).forEach(add);
    return out;
  }

  async text(clip?: Box): Promise<string> {
    return (await this.words(clip)).map((w) => w.text).join(" ");
  }

  /** Is `needle` present in the OCR'd text? Matches against the JOINED text, so multi-word
   *  phrases ("File System") work — tesseract returns each word separately. */
  async hasText(needle: string | RegExp, clip?: Box): Promise<boolean> {
    const re = typeof needle === "string" ? new RegExp(escapeRe(needle), "i") : needle;
    return re.test(await this.text(clip));
  }

  /** Centre of the first confident word matching `needle` (case-insensitive), or null. */
  async locate(needle: string | RegExp, clip?: Box): Promise<{ x: number; y: number } | null> {
    const re = typeof needle === "string" ? new RegExp(escapeRe(needle), "i") : needle;
    for (const w of await this.words(clip))
      if (w.confidence > 40 && re.test(w.text))
        return { x: w.box.x + w.box.w / 2, y: w.box.y + w.box.h / 2 };
    return null;
  }

  /** Red-channel variance of the frame — ~0 on a blank/uniform screen, high on a real one.
   *  Drawn onto our own canvas because Guacamole's own canvases don't read back. */
  async variance(clip?: Box): Promise<number> {
    const b64 = (await this.shot(clip)).toString("base64");
    return this.page.evaluate(async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const cv = document.createElement("canvas");
      cv.width = img.width;
      cv.height = img.height;
      const ctx = cv.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.width, img.height);
      let s = 0,
        s2 = 0,
        n = 0;
      for (let i = 0; i < data.length; i += 4) {
        const v = data[i]!;
        s += v;
        s2 += v * v;
        n++;
      }
      return s2 / n - (s / n) ** 2;
    }, b64);
  }

  static async dispose() {
    if (worker) {
      await (await worker).terminate();
      worker = null;
    }
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
