import { createTypstCompiler, CompileFormatEnum, type TypstCompiler } from '@myriaddreamin/typst.ts/compiler';
import { createTypstRenderer, type TypstRenderer } from '@myriaddreamin/typst.ts/renderer';
import { loadFonts } from '@myriaddreamin/typst.ts/options.init';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import newCMRegularUrl from '../assets/fonts/NewCM10-Regular.otf?url';
import newCMBoldUrl from '../assets/fonts/NewCM10-Bold.otf?url';
import newCMItalicUrl from '../assets/fonts/NewCM10-Italic.otf?url';
import newCMBoldItalicUrl from '../assets/fonts/NewCM10-BoldItalic.otf?url';
import newCMMathUrl from '../assets/fonts/NewCMMath-Regular.otf?url';

export interface CompileSVGResult {
  svgs: string[];
  pageCount: number;
  durationMs: number;
}

export interface CompilePDFResult {
  pdf: Uint8Array;
  pageCount: number;
  durationMs: number;
}

let compilerPromise: Promise<TypstCompiler> | null = null;
let rendererPromise: Promise<TypstRenderer> | null = null;
let compileQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = compileQueue.then(fn, fn);
  compileQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function getCompiler(): Promise<TypstCompiler> {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      const compiler = createTypstCompiler();
      await compiler.init({
        beforeBuild: [
          loadFonts(
            [
              newCMRegularUrl,
              newCMBoldUrl,
              newCMItalicUrl,
              newCMBoldItalicUrl,
              newCMMathUrl,
            ],
            { assets: false },
          ),
        ],
        getModule: () => fetch(compilerWasmUrl),
      });
      return compiler;
    })().catch((err) => {
      compilerPromise = null;
      throw err;
    });
  }
  return compilerPromise;
}

async function getRenderer(): Promise<TypstRenderer> {
  if (!rendererPromise) {
    rendererPromise = (async () => {
      const renderer = createTypstRenderer();
      await renderer.init({
        beforeBuild: [],
        getModule: () => fetch(rendererWasmUrl),
      });
      return renderer;
    })().catch((err) => {
      rendererPromise = null;
      throw err;
    });
  }
  return rendererPromise;
}

function formatDiagnostics(diagnostics: unknown): string {
  if (!diagnostics) return '';
  if (typeof diagnostics === 'string') return diagnostics.trim();
  if (Array.isArray(diagnostics)) {
    return diagnostics
      .map((d) => {
        if (typeof d === 'string') return d;
        if (d && typeof d === 'object') {
          const obj = d as Record<string, unknown>;
          const range = obj.range ? `${obj.range}: ` : '';
          const sev = obj.severity ? `${obj.severity}: ` : '';
          return `${range}${sev}${String(obj.message || JSON.stringify(obj))}`;
        }
        return String(d);
      })
      .filter(Boolean)
      .join('\n');
  }
  return String(diagnostics);
}

/**
 * Splits a multi-page typst-doc SVG into individual per-page SVG strings so
 * each page renders as a crisp A4 sheet in the preview pane.
 */
function splitSvgByPages(
  fullSvg: string,
  pages: { pageOffset: number; width: number; height: number }[],
): string[] {
  if (pages.length <= 1 || typeof DOMParser === 'undefined') {
    return [fullSvg];
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(fullSvg, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') {
      return [fullSvg];
    }
    const pageGroups = Array.from(root.querySelectorAll(':scope > g.typst-page, g.typst-page'));
    if (pageGroups.length !== pages.length) {
      return [fullSvg];
    }

    const serializer = new XMLSerializer();
    return pages.map((page, idx) => {
      const clone = root.cloneNode(true) as SVGElement;
      const cloneGroups = Array.from(clone.querySelectorAll(':scope > g.typst-page, g.typst-page'));
      cloneGroups.forEach((g, gIdx) => {
        if (gIdx !== idx) {
          g.remove();
        } else {
          g.setAttribute('transform', 'translate(0, 0)');
        }
      });
      const w = page.width.toFixed(3);
      const h = page.height.toFixed(3);
      clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
      clone.setAttribute('width', w);
      clone.setAttribute('height', h);
      clone.setAttribute('data-width', w);
      clone.setAttribute('data-height', h);
      return serializer.serializeToString(clone);
    });
  } catch {
    return [fullSvg];
  }
}

export async function compileToSVG(source: string): Promise<CompileSVGResult> {
  return enqueue(async () => {
    const t0 = performance.now();
    const compiler = await getCompiler();
    const renderer = await getRenderer();

    await compiler.reset();
    compiler.addSource('/main.typ', source);
    const compiled = await compiler.compile({
      mainFilePath: '/main.typ',
      format: CompileFormatEnum.vector,
      diagnostics: 'unix',
    });

    const diagText = formatDiagnostics(compiled.diagnostics);
    if (!compiled.result) {
      throw new Error(diagText || 'Typst compilation failed.');
    }

    let svgs: string[] = [];
    let pageCount = 1;
    await renderer.runWithSession(async (session) => {
      renderer.manipulateData({
        renderSession: session,
        action: 'reset',
        data: compiled.result!,
      });
      const pages = session.retrievePagesInfo();
      pageCount = Math.max(1, pages.length);
      const fullSvg = await renderer.renderSvg({ renderSession: session });
      svgs = splitSvgByPages(fullSvg, pages);
    });

    return {
      svgs,
      pageCount,
      durationMs: Math.round(performance.now() - t0),
    };
  });
}

export async function compileToPDF(source: string): Promise<CompilePDFResult> {
  return enqueue(async () => {
    const t0 = performance.now();
    const compiler = await getCompiler();

    await compiler.reset();
    compiler.addSource('/main.typ', source);

    // Measure page count via vector artifact first so metadata stays accurate.
    const vecRes = await compiler.compile({
      mainFilePath: '/main.typ',
      format: CompileFormatEnum.vector,
      diagnostics: 'unix',
    });
    const vecDiag = formatDiagnostics(vecRes.diagnostics);
    if (!vecRes.result) {
      throw new Error(vecDiag || 'Typst compilation failed.');
    }

    let pageCount = 1;
    const renderer = await getRenderer();
    await renderer.runWithSession(async (session) => {
      renderer.manipulateData({
        renderSession: session,
        action: 'reset',
        data: vecRes.result!,
      });
      pageCount = Math.max(1, session.retrievePagesInfo().length);
    });

    await compiler.reset();
    compiler.addSource('/main.typ', source);
    const pdfRes = await compiler.compile({
      mainFilePath: '/main.typ',
      format: CompileFormatEnum.pdf,
      diagnostics: 'unix',
    });
    const pdfDiag = formatDiagnostics(pdfRes.diagnostics);
    if (!pdfRes.result) {
      throw new Error(pdfDiag || 'Typst PDF compilation failed.');
    }

    return {
      pdf: pdfRes.result,
      pageCount,
      durationMs: Math.round(performance.now() - t0),
    };
  });
}

export async function warmupTypst(): Promise<void> {
  await Promise.all([getCompiler(), getRenderer()]);
}
