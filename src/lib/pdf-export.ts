import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Font as FontkitFont } from '@pdf-lib/fontkit';
import * as fontkitModule from '@pdf-lib/fontkit';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib';

type PdfLibFontkit = Parameters<PDFDocument['registerFontkit']>[0];

export interface PdfReportMeta {
  generatedBy: string;
  generatedAtTh: string;
}

export interface GenerateThaiReportPdfOptions {
  subtitle?: string;
  orientation?: 'landscape' | 'portrait';
  columnWeights?: number[];
}

interface CachedFontBundle {
  regularBytes: Uint8Array;
  semiBoldBytes: Uint8Array;
  boldBytes: Uint8Array;
  regularFk: FontkitFont;
  semiBoldFk: FontkitFont;
  boldFk: FontkitFont;
}

interface EmbeddedFontPair {
  pdfFont: PDFFont;
  fkFont: FontkitFont;
}

const A4_PORTRAIT: readonly [number, number] = [595.28, 841.89];
const A4_LANDSCAPE: readonly [number, number] = [841.89, 595.28];

const MARGIN_X = 30;
const BANNER_HEIGHT = 56;
const ACCENT_BAR_HEIGHT = 2.5;
const HEADER_GAP = 14;
const FOOTER_Y = 22;
const FOOTER_DIVIDER_Y = 36;
const BOTTOM_MARGIN = 46;

const HEADER_FONT_SIZE = 9.5;
const CELL_FONT_SIZE = 9;
const LINE_HEIGHT_RATIO = 1.35;
const CELL_PAD_X = 6;
const CELL_PAD_TOP = 6;
const CELL_PAD_BOTTOM = 5;

// DocuPulse brand palette
const COLOR_NAVY = rgb(20 / 255, 43 / 255, 70 / 255); // #142B46
const COLOR_NAVY_SUBTLE = rgb(29 / 255, 59 / 255, 94 / 255);
const COLOR_TEAL = rgb(18 / 255, 166 / 255, 160 / 255); // #12A6A0
const COLOR_TEAL_LIGHT = rgb(104 / 255, 224 / 255, 220 / 255);
const COLOR_WHITE = rgb(1, 1, 1);
const COLOR_HEADER_META = rgb(232 / 255, 237 / 255, 242 / 255); // #E8EDF2
const COLOR_ZEBRA = rgb(244 / 255, 248 / 255, 255 / 255); // #F4F8FF
const COLOR_BORDER = rgb(220 / 255, 229 / 255, 239 / 255); // #DCE5EF
const COLOR_TEXT = rgb(20 / 255, 43 / 255, 70 / 255);
const COLOR_TEXT_MUTED = rgb(90 / 255, 108 / 255, 130 / 255);

const globalForPdfFonts = globalThis as unknown as {
  __docupulsePdfFontBundlePromise?: Promise<CachedFontBundle>;
};

const wordSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('th', { granularity: 'word' })
    : null;

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('th', { granularity: 'grapheme' })
    : null;

function resolveFontkit(): PdfLibFontkit {
  const mod = fontkitModule as unknown as PdfLibFontkit & { default?: PdfLibFontkit };
  return mod.default ?? mod;
}

async function loadThaiFontBundle(): Promise<CachedFontBundle> {
  if (!globalForPdfFonts.__docupulsePdfFontBundlePromise) {
    globalForPdfFonts.__docupulsePdfFontBundlePromise = (async () => {
      const fontsDir = path.resolve(process.cwd(), 'public', 'fonts');
      const [regularBuf, semiBoldBuf, boldBuf] = await Promise.all([
        readFile(path.join(fontsDir, 'IBMPlexSansThai-Regular.ttf')),
        readFile(path.join(fontsDir, 'IBMPlexSansThai-SemiBold.ttf')),
        readFile(path.join(fontsDir, 'IBMPlexSansThai-Bold.ttf')),
      ]);

      const fk = resolveFontkit();
      const regularBytes = new Uint8Array(regularBuf);
      const semiBoldBytes = new Uint8Array(semiBoldBuf);
      const boldBytes = new Uint8Array(boldBuf);

      return {
        regularBytes,
        semiBoldBytes,
        boldBytes,
        regularFk: fk.create(regularBytes),
        semiBoldFk: fk.create(semiBoldBytes),
        boldFk: fk.create(boldBytes),
      };
    })().catch((err) => {
      globalForPdfFonts.__docupulsePdfFontBundlePromise = undefined;
      throw err;
    });
  }

  return globalForPdfFonts.__docupulsePdfFontBundlePromise;
}

function sanitizeTextForFont(rawText: string, fkFont: FontkitFont): string {
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200D\uFEFF]/g, '');

  let result = '';
  for (const ch of normalized) {
    if (ch === '\n' || ch === ' ') {
      result += ch;
      continue;
    }
    const cp = ch.codePointAt(0);
    if (cp !== undefined && fkFont.hasGlyphForCodePoint(cp)) {
      result += ch;
    } else {
      result += '?';
    }
  }
  return result;
}

function measureTextWidth(text: string, fkFont: FontkitFont, fontSize: number): number {
  if (!text) {
    return 0;
  }
  const run = fkFont.layout(text);
  return (run.advanceWidth / fkFont.unitsPerEm) * fontSize;
}

function segmentWords(text: string): string[] {
  if (wordSegmenter) {
    return Array.from(wordSegmenter.segment(text), (s) => s.segment);
  }
  return text.split(/(\s+)/).filter((part) => part.length > 0);
}

function segmentGraphemes(text: string): string[] {
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

/**
 * Wraps text into lines within `maxWidth`, respecting Thai `Intl.Segmenter` word and grapheme
 * boundaries so upper/lower vowels and tone marks never break mid-cluster.
 */
function wrapThaiText(
  rawText: string,
  fkFont: FontkitFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeText = sanitizeTextForFont(rawText, fkFont);
  if (!safeText.trim()) {
    return [''];
  }

  const effectiveMaxWidth = Math.max(maxWidth, fontSize);
  const paragraphs = safeText.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }

    const words = segmentWords(paragraph);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine + word;
      if (measureTextWidth(candidate, fkFont, fontSize) <= effectiveMaxWidth) {
        currentLine = candidate;
        continue;
      }

      if (currentLine.trim().length > 0) {
        lines.push(currentLine.trimEnd());
        currentLine = '';
      }

      const trimmedStartWord = word.replace(/^\s+/, '');
      if (!trimmedStartWord) {
        continue;
      }

      if (measureTextWidth(trimmedStartWord, fkFont, fontSize) <= effectiveMaxWidth) {
        currentLine = trimmedStartWord;
        continue;
      }

      // Word itself is wider than the column: split on grapheme clusters (keeps Thai clusters intact).
      const graphemes = segmentGraphemes(trimmedStartWord);
      for (const grapheme of graphemes) {
        const nextCluster = currentLine + grapheme;
        if (
          currentLine.length > 0 &&
          measureTextWidth(nextCluster, fkFont, fontSize) > effectiveMaxWidth
        ) {
          lines.push(currentLine);
          currentLine = grapheme;
        } else {
          currentLine = nextCluster;
        }
      }
    }

    if (currentLine.length > 0) {
      lines.push(currentLine.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}

function getOrRegisterPageFontKey(
  pageFontKeys: WeakMap<PDFPage, Map<PDFFont, PDFName>>,
  page: PDFPage,
  pdfFont: PDFFont
): PDFName {
  let map = pageFontKeys.get(page);
  if (!map) {
    map = new Map<PDFFont, PDFName>();
    pageFontKeys.set(page, map);
  }
  let key = map.get(pdfFont);
  if (!key) {
    key = page.node.newFontDictionary(pdfFont.name, pdfFont.ref);
    map.set(pdfFont, key);
  }
  return key;
}

/**
 * Draws a single line of text applying OpenType GPOS (`xOffset`, `yOffset`, `xAdvance`) positioning
 * from `fontkit.layout` so stacked Thai vowels, tone marks, and `sara am` render at exact offsets.
 */
function drawPositionedThaiLine(
  page: PDFPage,
  pageFontKeys: WeakMap<PDFPage, Map<PDFFont, PDFName>>,
  text: string,
  opts: {
    x: number;
    y: number;
    font: EmbeddedFontPair;
    size: number;
    color: RGB;
  }
): void {
  const safeText = sanitizeTextForFont(text, opts.font.fkFont);
  if (!safeText) {
    return;
  }

  const encodedHex = opts.font.pdfFont.encodeText(safeText).asString();
  const run = opts.font.fkFont.layout(safeText);

  if (encodedHex.length !== run.glyphs.length * 4) {
    page.drawText(safeText, {
      x: opts.x,
      y: opts.y,
      font: opts.font.pdfFont,
      size: opts.size,
      color: opts.color,
    });
    return;
  }

  const fontKey = getOrRegisterPageFontKey(pageFontKeys, page, opts.font.pdfFont);
  const scale = opts.size / opts.font.fkFont.unitsPerEm;
  const ops = [
    pushGraphicsState(),
    beginText(),
    setFillingColor(opts.color),
    setFontAndSize(fontKey, opts.size),
  ];

  let penX = opts.x;
  const penY = opts.y;
  let pendingHex = '';
  let pendingStartX = penX;

  for (let i = 0; i < run.glyphs.length; i++) {
    const glyph = run.glyphs[i]!;
    const pos = run.positions[i]!;
    const gidHex = encodedHex.slice(i * 4, i * 4 + 4);

    if (pos.xOffset === 0 && pos.yOffset === 0 && pos.xAdvance === glyph.advanceWidth) {
      if (!pendingHex) {
        pendingStartX = penX;
      }
      pendingHex += gidHex;
    } else {
      if (pendingHex) {
        ops.push(setTextMatrix(1, 0, 0, 1, pendingStartX, penY));
        ops.push(showText(PDFHexString.of(pendingHex)));
        pendingHex = '';
      }
      const gx = penX + pos.xOffset * scale;
      const gy = penY + pos.yOffset * scale;
      ops.push(setTextMatrix(1, 0, 0, 1, gx, gy));
      ops.push(showText(PDFHexString.of(gidHex)));
    }

    penX += pos.xAdvance * scale;
  }

  if (pendingHex) {
    ops.push(setTextMatrix(1, 0, 0, 1, pendingStartX, penY));
    ops.push(showText(PDFHexString.of(pendingHex)));
  }

  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
}

function computeRowHeight(lineCount: number, fontSize: number): number {
  const lineHeight = fontSize * LINE_HEIGHT_RATIO;
  return CELL_PAD_TOP + fontSize * 1.32 + Math.max(0, lineCount - 1) * lineHeight + CELL_PAD_BOTTOM;
}

function computeColumnWidths(
  headers: string[],
  rows: string[][],
  tableWidth: number,
  semiBoldFk: FontkitFont,
  regularFk: FontkitFont,
  explicitWeights?: number[]
): number[] {
  const colCount = headers.length;
  if (colCount === 0) {
    return [];
  }

  if (explicitWeights && explicitWeights.length === colCount) {
    const totalW = explicitWeights.reduce((acc, w) => acc + Math.max(1, w), 0);
    return explicitWeights.map((w) => (Math.max(1, w) / totalW) * tableWidth);
  }

  const sampleRows = rows.slice(0, 40);
  const rawWeights = headers.map((header, colIdx) => {
    const headerW = measureTextWidth(sanitizeTextForFont(header, semiBoldFk), semiBoldFk, HEADER_FONT_SIZE);
    let maxSampleW = headerW;
    for (const row of sampleRows) {
      const cell = sanitizeTextForFont(String(row[colIdx] ?? ''), regularFk);
      const firstLine = cell.split('\n')[0] ?? '';
      const clipped = firstLine.slice(0, 42);
      const cellW = measureTextWidth(clipped, regularFk, CELL_FONT_SIZE);
      if (cellW > maxSampleW) {
        maxSampleW = cellW;
      }
    }
    return Math.max(46, Math.min(250, maxSampleW + CELL_PAD_X * 2 + 8));
  });

  const minWidth = Math.min(48, tableWidth / colCount);
  const maxWidth = tableWidth * 0.44;
  const totalRaw = rawWeights.reduce((acc, w) => acc + w, 0) || colCount;

  const scaled = rawWeights.map((w) =>
    Math.max(minWidth, Math.min(maxWidth, (w / totalRaw) * tableWidth))
  );
  const scaledSum = scaled.reduce((acc, w) => acc + w, 0);
  const ratio = tableWidth / scaledSum;
  return scaled.map((w) => w * ratio);
}

function drawPageBanner(
  page: PDFPage,
  pageFontKeys: WeakMap<PDFPage, Map<PDFFont, PDFName>>,
  fonts: { regular: EmbeddedFontPair; semiBold: EmbeddedFontPair; bold: EmbeddedFontPair },
  params: {
    pageWidth: number;
    pageHeight: number;
    title: string;
    subtitle?: string;
    generatedBy: string;
    generatedAtTh: string;
  }
): number {
  const { pageWidth, pageHeight, title, subtitle, generatedBy, generatedAtTh } = params;
  const bannerY = pageHeight - BANNER_HEIGHT;

  // Navy #142B46 top banner
  page.drawRectangle({
    x: 0,
    y: bannerY,
    width: pageWidth,
    height: BANNER_HEIGHT,
    color: COLOR_NAVY,
  });

  // Teal #12A6A0 accent line directly under banner
  page.drawRectangle({
    x: 0,
    y: bannerY - ACCENT_BAR_HEIGHT,
    width: pageWidth,
    height: ACCENT_BAR_HEIGHT,
    color: COLOR_TEAL,
  });

  drawPositionedThaiLine(page, pageFontKeys, 'DocuPulse  ·  Quality Document Control System', {
    x: MARGIN_X,
    y: pageHeight - 19,
    font: fonts.semiBold,
    size: 8.5,
    color: COLOR_TEAL_LIGHT,
  });

  const rightLine1 = `ผู้ส่งออก: ${generatedBy || '-'}`;
  const rightLine2 = `วันที่พิมพ์: ${generatedAtTh || '-'} น.`;
  const right1W = measureTextWidth(
    sanitizeTextForFont(rightLine1, fonts.regular.fkFont),
    fonts.regular.fkFont,
    8.5
  );
  const right2W = measureTextWidth(
    sanitizeTextForFont(rightLine2, fonts.regular.fkFont),
    fonts.regular.fkFont,
    8.5
  );

  const maxTitleWidth = Math.max(
    180,
    pageWidth - MARGIN_X * 2 - Math.max(right1W, right2W) - 18
  );
  const titleLines = wrapThaiText(title, fonts.bold.fkFont, 13, maxTitleWidth);
  drawPositionedThaiLine(page, pageFontKeys, titleLines[0] ?? title, {
    x: MARGIN_X,
    y: pageHeight - 40,
    font: fonts.bold,
    size: 13,
    color: COLOR_WHITE,
  });

  drawPositionedThaiLine(page, pageFontKeys, rightLine1, {
    x: pageWidth - MARGIN_X - right1W,
    y: pageHeight - 23,
    font: fonts.regular,
    size: 8.5,
    color: COLOR_HEADER_META,
  });
  drawPositionedThaiLine(page, pageFontKeys, rightLine2, {
    x: pageWidth - MARGIN_X - right2W,
    y: pageHeight - 38,
    font: fonts.regular,
    size: 8.5,
    color: COLOR_HEADER_META,
  });

  let cursorY = bannerY - ACCENT_BAR_HEIGHT - HEADER_GAP;
  if (subtitle?.trim()) {
    const maxSubWidth = pageWidth - MARGIN_X * 2;
    const rawParagraphs = subtitle
      .trim()
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const truncationParagraphs = rawParagraphs.filter((line) => line.startsWith('แสดงข้อมูล '));
    const filterParagraphs = rawParagraphs.filter((line) => !line.startsWith('แสดงข้อมูล '));

    const filterLines =
      filterParagraphs.length > 0
        ? wrapThaiText(filterParagraphs.join('\n'), fonts.regular.fkFont, 8.5, maxSubWidth).slice(0, 2)
        : [];
    const truncationLines =
      truncationParagraphs.length > 0
        ? wrapThaiText(truncationParagraphs.join('\n'), fonts.semiBold.fkFont, 8.5, maxSubWidth)
        : [];

    for (const subLine of filterLines) {
      drawPositionedThaiLine(page, pageFontKeys, subLine, {
        x: MARGIN_X,
        y: cursorY - 8,
        font: fonts.regular,
        size: 8.5,
        color: COLOR_TEXT_MUTED,
      });
      cursorY -= 12;
    }
    for (const noticeLine of truncationLines) {
      drawPositionedThaiLine(page, pageFontKeys, noticeLine, {
        x: MARGIN_X,
        y: cursorY - 8,
        font: fonts.semiBold,
        size: 8.5,
        color: rgb(195 / 255, 43 / 255, 131 / 255),
      });
      cursorY -= 12;
    }
    cursorY -= 4;
  }

  return cursorY;
}

function drawTableRow(
  page: PDFPage,
  pageFontKeys: WeakMap<PDFPage, Map<PDFFont, PDFName>>,
  opts: {
    startX: number;
    topY: number;
    colWidths: number[];
    cellLines: string[][];
    rowHeight: number;
    font: EmbeddedFontPair;
    fontSize: number;
    bgColor: RGB;
    textColor: RGB;
    borderColor: RGB;
    bottomAccentColor?: RGB;
  }
): void {
  const totalWidth = opts.colWidths.reduce((a, b) => a + b, 0);
  const bottomY = opts.topY - opts.rowHeight;

  page.drawRectangle({
    x: opts.startX,
    y: bottomY,
    width: totalWidth,
    height: opts.rowHeight,
    color: opts.bgColor,
    borderColor: opts.borderColor,
    borderWidth: 0.5,
  });

  if (opts.bottomAccentColor) {
    page.drawRectangle({
      x: opts.startX,
      y: bottomY,
      width: totalWidth,
      height: 1.5,
      color: opts.bottomAccentColor,
    });
  }

  const lineHeight = opts.fontSize * LINE_HEIGHT_RATIO;
  let colX = opts.startX;

  for (let colIdx = 0; colIdx < opts.colWidths.length; colIdx++) {
    const colWidth = opts.colWidths[colIdx]!;
    if (colIdx > 0) {
      page.drawLine({
        start: { x: colX, y: opts.topY },
        end: { x: colX, y: bottomY },
        thickness: 0.5,
        color: opts.borderColor,
      });
    }

    const lines = opts.cellLines[colIdx] ?? [''];
    let baselineY = opts.topY - CELL_PAD_TOP - opts.fontSize * 0.98;
    for (const line of lines) {
      if (line) {
        drawPositionedThaiLine(page, pageFontKeys, line, {
          x: colX + CELL_PAD_X,
          y: baselineY,
          font: opts.font,
          size: opts.fontSize,
          color: opts.textColor,
        });
      }
      baselineY -= lineHeight;
    }

    colX += colWidth;
  }
}

/**
 * Generates an A4 Thai-safe PDF report with bundled `IBM Plex Sans Thai` fonts,
 * DocuPulse Navy `#142B46` / Teal `#12A6A0` branding, Thai-aware word/grapheme wrapping
 * (`1.35` line height), repeating table headers on page breaks, and `หน้า X / Y` footers.
 */
export async function generateThaiReportPdf(
  title: string,
  headers: string[],
  rows: string[][],
  meta: PdfReportMeta,
  options?: GenerateThaiReportPdfOptions
): Promise<Uint8Array> {
  const bundle = await loadThaiFontBundle();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(resolveFontkit());

  pdfDoc.setTitle(title);
  pdfDoc.setCreator('DocuPulse Quality Document Control System');
  pdfDoc.setProducer('DocuPulse PDF Engine (pdf-lib)');

  const [regularPdf, semiBoldPdf, boldPdf] = await Promise.all([
    pdfDoc.embedFont(bundle.regularBytes, { subset: true }),
    pdfDoc.embedFont(bundle.semiBoldBytes, { subset: true }),
    pdfDoc.embedFont(bundle.boldBytes, { subset: true }),
  ]);

  const fonts = {
    regular: { pdfFont: regularPdf, fkFont: bundle.regularFk },
    semiBold: { pdfFont: semiBoldPdf, fkFont: bundle.semiBoldFk },
    bold: { pdfFont: boldPdf, fkFont: bundle.boldFk },
  };

  const orientation =
    options?.orientation ?? (headers.length >= 5 ? 'landscape' : 'portrait');
  const [pageWidth, pageHeight] = orientation === 'landscape' ? A4_LANDSCAPE : A4_PORTRAIT;
  const tableWidth = pageWidth - MARGIN_X * 2;
  const pageFontKeys = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();

  const safeHeaders = headers.length > 0 ? headers : ['รายละเอียด'];
  const colWidths = computeColumnWidths(
    safeHeaders,
    rows,
    tableWidth,
    fonts.semiBold.fkFont,
    fonts.regular.fkFont,
    options?.columnWeights
  );

  const headerCellLines = safeHeaders.map((h, idx) =>
    wrapThaiText(h, fonts.semiBold.fkFont, HEADER_FONT_SIZE, colWidths[idx]! - CELL_PAD_X * 2)
  );
  const headerMaxLines = Math.max(1, ...headerCellLines.map((l) => l.length));
  const headerRowHeight = computeRowHeight(headerMaxLines, HEADER_FONT_SIZE);

  const startNewPage = (): { page: PDFPage; cursorY: number } => {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    let cursorY = drawPageBanner(page, pageFontKeys, fonts, {
      pageWidth,
      pageHeight,
      title,
      subtitle: options?.subtitle,
      generatedBy: meta.generatedBy,
      generatedAtTh: meta.generatedAtTh,
    });

    drawTableRow(page, pageFontKeys, {
      startX: MARGIN_X,
      topY: cursorY,
      colWidths,
      cellLines: headerCellLines,
      rowHeight: headerRowHeight,
      font: fonts.semiBold,
      fontSize: HEADER_FONT_SIZE,
      bgColor: COLOR_NAVY_SUBTLE,
      textColor: COLOR_WHITE,
      borderColor: COLOR_NAVY_SUBTLE,
      bottomAccentColor: COLOR_TEAL,
    });
    cursorY -= headerRowHeight;
    return { page, cursorY };
  };

  let { page, cursorY } = startNewPage();

  if (rows.length === 0) {
    const emptyMsg = ['ไม่มีข้อมูลตามเงื่อนไขที่ระบุ'];
    const emptyHeight = computeRowHeight(1, CELL_FONT_SIZE);
    drawTableRow(page, pageFontKeys, {
      startX: MARGIN_X,
      topY: cursorY,
      colWidths: [tableWidth],
      cellLines: [emptyMsg],
      rowHeight: emptyHeight,
      font: fonts.regular,
      fontSize: CELL_FONT_SIZE,
      bgColor: COLOR_WHITE,
      textColor: COLOR_TEXT_MUTED,
      borderColor: COLOR_BORDER,
    });
  } else {
    const lineHeight = CELL_FONT_SIZE * LINE_HEIGHT_RATIO;

    for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
      const row = rows[rowIdx]!;
      const wrappedCells = safeHeaders.map((_, colIdx) =>
        wrapThaiText(
          String(row[colIdx] ?? ''),
          fonts.regular.fkFont,
          CELL_FONT_SIZE,
          colWidths[colIdx]! - CELL_PAD_X * 2
        )
      );

      const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
      const rowHeight = computeRowHeight(maxLines, CELL_FONT_SIZE);
      const maxPageBodyHeight = cursorY - BOTTOM_MARGIN;

      if (rowHeight <= maxPageBodyHeight) {
        drawTableRow(page, pageFontKeys, {
          startX: MARGIN_X,
          topY: cursorY,
          colWidths,
          cellLines: wrappedCells,
          rowHeight,
          font: fonts.regular,
          fontSize: CELL_FONT_SIZE,
          bgColor: rowIdx % 2 === 1 ? COLOR_ZEBRA : COLOR_WHITE,
          textColor: COLOR_TEXT,
          borderColor: COLOR_BORDER,
        });
        cursorY -= rowHeight;
        continue;
      }

      // Advance to a fresh page before drawing if row won't fit on current page
      ({ page, cursorY } = startNewPage());
      const freshBodyHeight = cursorY - BOTTOM_MARGIN;

      if (rowHeight <= freshBodyHeight) {
        drawTableRow(page, pageFontKeys, {
          startX: MARGIN_X,
          topY: cursorY,
          colWidths,
          cellLines: wrappedCells,
          rowHeight,
          font: fonts.regular,
          fontSize: CELL_FONT_SIZE,
          bgColor: rowIdx % 2 === 1 ? COLOR_ZEBRA : COLOR_WHITE,
          textColor: COLOR_TEXT,
          borderColor: COLOR_BORDER,
        });
        cursorY -= rowHeight;
      } else {
        // Extremely tall cell exceeding one full page: slice lines cleanly across pages
        const maxLinesPerPage = Math.max(
          1,
          Math.floor((freshBodyHeight - CELL_PAD_TOP - CELL_PAD_BOTTOM - CELL_FONT_SIZE * 1.32) / lineHeight) + 1
        );
        for (let lineOffset = 0; lineOffset < maxLines; lineOffset += maxLinesPerPage) {
          if (lineOffset > 0) {
            ({ page, cursorY } = startNewPage());
          }
          const sliceCells = wrappedCells.map((lines) => {
            const slice = lines.slice(lineOffset, lineOffset + maxLinesPerPage);
            return slice.length > 0 ? slice : [''];
          });
          const sliceMax = Math.max(1, ...sliceCells.map((l) => l.length));
          const sliceHeight = computeRowHeight(sliceMax, CELL_FONT_SIZE);
          drawTableRow(page, pageFontKeys, {
            startX: MARGIN_X,
            topY: cursorY,
            colWidths,
            cellLines: sliceCells,
            rowHeight: sliceHeight,
            font: fonts.regular,
            fontSize: CELL_FONT_SIZE,
            bgColor: rowIdx % 2 === 1 ? COLOR_ZEBRA : COLOR_WHITE,
            textColor: COLOR_TEXT,
            borderColor: COLOR_BORDER,
          });
          cursorY -= sliceHeight;
        }
      }
    }
  }

  // Stamp page numbers (`หน้า X / Y`) on every page
  const allPages = pdfDoc.getPages();
  const totalPages = allPages.length;
  const footerLeft = `DocuPulse — ระบบควบคุมเอกสารคุณภาพ (ข้อมูล ณ วันที่ ${meta.generatedAtTh || '-'})`;

  for (let i = 0; i < totalPages; i++) {
    const p = allPages[i]!;
    p.drawLine({
      start: { x: MARGIN_X, y: FOOTER_DIVIDER_Y },
      end: { x: pageWidth - MARGIN_X, y: FOOTER_DIVIDER_Y },
      thickness: 0.6,
      color: COLOR_BORDER,
    });

    drawPositionedThaiLine(p, pageFontKeys, footerLeft, {
      x: MARGIN_X,
      y: FOOTER_Y,
      font: fonts.regular,
      size: 8,
      color: COLOR_TEXT_MUTED,
    });

    const pageLabel = `หน้า ${i + 1} / ${totalPages}`;
    const pageLabelW = measureTextWidth(pageLabel, fonts.semiBold.fkFont, 8.5);
    drawPositionedThaiLine(p, pageFontKeys, pageLabel, {
      x: pageWidth - MARGIN_X - pageLabelW,
      y: FOOTER_Y,
      font: fonts.semiBold,
      size: 8.5,
      color: COLOR_TEXT,
    });
  }

  return await pdfDoc.save();
}
