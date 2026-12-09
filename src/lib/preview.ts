import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { ALLOWED_MIME_BY_EXT, type AllowedExt } from '@/lib/file-vault';

export interface PreviewSheet {
  name: string;
  rows: string[][];
  truncated?: boolean;
}

export type PreviewPayload =
  | {
      kind: 'binary';
      ext: 'pdf' | 'jpg' | 'png';
      mime: string;
      base64: string;
      byteLength: number;
    }
  | {
      kind: 'html';
      ext: 'docx';
      mime: string;
      html: string;
      messages: string[];
    }
  | {
      kind: 'sheets';
      ext: 'xls' | 'xlsx';
      mime: string;
      sheets: PreviewSheet[];
    }
  | {
      kind: 'fallback';
      ext: 'doc';
      mime: string;
      extractedText: string | null;
      message: string;
    };

const MAX_PREVIEW_SHEETS = 20;
const MAX_PREVIEW_ROWS_PER_SHEET = 500;
const MAX_PREVIEW_COLS_PER_ROW = 50;

const DANGEROUS_CONTAINER_PATTERN =
  /<(script|style|svg|math|iframe|object|embed|applet|frame|frameset|noscript|template|textarea|title)\b[^>]*>[\s\S]*?<\/\1[^>]*>/gi;
const DANGEROUS_SINGLE_TAG_PATTERN =
  /<\/?(script|style|svg|math|iframe|object|embed|applet|frame|frameset|noscript|template|textarea|title)\b[^>]*>/gi;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'sub',
  'sup',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  'a',
  'img',
  'span',
  'div',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'col']);

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeHtmlEntitiesForUrl(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&(colon|tab|newline|amp|lt|gt|quot|apos);/gi, (m, name: string) => {
      switch (name.toLowerCase()) {
        case 'colon':
          return ':';
        case 'tab':
          return '\t';
        case 'newline':
          return '\n';
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return m;
      }
    });
}

function isSafeLinkHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  const normalized = decodeHtmlEntitiesForUrl(trimmed).replace(/[\u0000-\u0020\u007f]/g, '');
  if (/^(https?:\/\/|mailto:|#)/i.test(normalized)) {
    return trimmed;
  }
  return null;
}

function isSafeImageSrc(rawSrc: string): string | null {
  const trimmed = rawSrc.trim();
  const normalized = decodeHtmlEntitiesForUrl(trimmed).replace(/[\u0000-\u0020\u007f]/g, '');
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(normalized)) {
    return normalized;
  }
  if (/^https?:\/\//i.test(normalized)) {
    return trimmed;
  }
  return null;
}

interface ParsedAttr {
  name: string;
  value: string;
}

function parseAttributes(attrSource: string): ParsedAttr[] {
  const attrs: ParsedAttr[] = [];
  let i = 0;
  const len = attrSource.length;

  while (i < len) {
    while (i < len && /\s/.test(attrSource[i]!)) {
      i++;
    }
    if (i >= len) break;
    if (attrSource[i] === '/') {
      i++;
      continue;
    }

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSource[i]!)) {
      i++;
    }
    const rawName = attrSource.slice(nameStart, i).toLowerCase();
    if (!rawName) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(attrSource[i]!)) {
      i++;
    }

    let value = '';
    if (i < len && attrSource[i] === '=') {
      i++;
      while (i < len && /\s/.test(attrSource[i]!)) {
        i++;
      }
      if (i < len && (attrSource[i] === '"' || attrSource[i] === "'")) {
        const quote = attrSource[i]!;
        i++;
        const valStart = i;
        while (i < len && attrSource[i] !== quote) {
          i++;
        }
        value = attrSource.slice(valStart, i);
        if (i < len && attrSource[i] === quote) {
          i++;
        }
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(attrSource[i]!)) {
          i++;
        }
        value = attrSource.slice(valStart, i);
      }
    }

    attrs.push({ name: rawName, value });
  }

  return attrs;
}

function sanitizeOpeningTag(tagName: string, attrSource: string): string {
  const parsed = parseAttributes(attrSource);
  const safeAttrs: string[] = [];
  const seen = new Set<string>();
  let hasHref = false;

  for (const attr of parsed) {
    if (attr.name.startsWith('on') || seen.has(attr.name)) {
      continue;
    }

    if (attr.name === 'id' && /^[a-zA-Z0-9_-]{1,64}$/.test(attr.value.trim())) {
      seen.add(attr.name);
      safeAttrs.push(`id="${escapeAttrValue(attr.value.trim())}"`);
      continue;
    }

    if ((tagName === 'td' || tagName === 'th') && (attr.name === 'colspan' || attr.name === 'rowspan')) {
      const span = Number.parseInt(attr.value.trim(), 10);
      if (Number.isInteger(span) && span >= 1 && span <= 100) {
        seen.add(attr.name);
        safeAttrs.push(`${attr.name}="${span}"`);
      }
      continue;
    }

    if (tagName === 'a' && attr.name === 'href') {
      const safeHref = isSafeLinkHref(attr.value);
      if (safeHref) {
        seen.add(attr.name);
        hasHref = true;
        safeAttrs.push(`href="${escapeAttrValue(safeHref)}"`);
      }
      continue;
    }

    if (tagName === 'img' && attr.name === 'src') {
      const safeSrc = isSafeImageSrc(attr.value);
      if (safeSrc) {
        seen.add(attr.name);
        safeAttrs.push(`src="${escapeAttrValue(safeSrc)}"`);
      }
      continue;
    }

    if (tagName === 'img' && attr.name === 'alt') {
      seen.add(attr.name);
      safeAttrs.push(`alt="${escapeAttrValue(attr.value)}"`);
      continue;
    }
  }

  if (tagName === 'a' && hasHref) {
    safeAttrs.push('target="_blank"', 'rel="noopener noreferrer"');
  }

  return safeAttrs.length > 0 ? `<${tagName} ${safeAttrs.join(' ')}>` : `<${tagName}>`;
}

/**
 * Sanitizes DOCX-extracted HTML via a strict tag/attribute allowlist and URL scheme verification.
 */
export function sanitizePreviewHtml(rawHtml: string): string {
  if (!rawHtml) {
    return '';
  }

  let current = rawHtml;
  let prev = '';
  while (current !== prev) {
    prev = current;
    current = current
      .replace(HTML_COMMENT_PATTERN, '')
      .replace(DANGEROUS_CONTAINER_PATTERN, '')
      .replace(DANGEROUS_SINGLE_TAG_PATTERN, '');
  }

  let out = '';
  let i = 0;
  const len = current.length;

  while (i < len) {
    const lt = current.indexOf('<', i);
    if (lt === -1) {
      out += current.slice(i);
      break;
    }

    if (lt > i) {
      out += current.slice(i, lt);
    }

    const nextChar = current[lt + 1];
    if (!nextChar || !/[a-zA-Z/]/.test(nextChar)) {
      out += '&lt;';
      i = lt + 1;
      continue;
    }

    let j = lt + 1;
    let inQuote: '"' | "'" | null = null;
    while (j < len) {
      const ch = current[j]!;
      if (inQuote) {
        if (ch === inQuote) {
          inQuote = null;
        }
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }

    if (j >= len || current[j] !== '>') {
      out += '&lt;';
      i = lt + 1;
      continue;
    }

    const inside = current.slice(lt + 1, j).trim();
    i = j + 1;

    const isClosing = inside.startsWith('/');
    const body = isClosing ? inside.slice(1).trim() : inside;
    const match = /^([a-zA-Z0-9-]+)([\s\S]*)$/.exec(body);
    if (!match) {
      continue;
    }

    const tagName = match[1]!.toLowerCase();
    const attrPart = match[2] ?? '';

    if (!ALLOWED_TAGS.has(tagName)) {
      continue;
    }

    if (isClosing) {
      if (!VOID_TAGS.has(tagName)) {
        out += `</${tagName}>`;
      }
      continue;
    }

    out += sanitizeOpeningTag(tagName, attrPart);
  }

  return out.trim();
}

function sanitizeSpreadsheetCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<\/?script\b[^>]*>/gi, '')
    .replace(/javascript\s*:/gi, '')
    .trim();
}

function parseSpreadsheetPreview(
  buffer: Buffer,
  ext: 'xls' | 'xlsx'
): PreviewPayload {
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellHTML: false,
    cellFormula: false,
  });

  const sheets: PreviewSheet[] = [];
  for (const name of workbook.SheetNames.slice(0, MAX_PREVIEW_SHEETS)) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;

    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });

    const truncated = rawRows.length > MAX_PREVIEW_ROWS_PER_SHEET;
    const rows = rawRows
      .slice(0, MAX_PREVIEW_ROWS_PER_SHEET)
      .map((row) =>
        (Array.isArray(row) ? row : [])
          .slice(0, MAX_PREVIEW_COLS_PER_ROW)
          .map((cell) => sanitizeSpreadsheetCell(cell))
      );

    sheets.push({
      name,
      rows,
      ...(truncated ? { truncated: true } : {}),
    });
  }

  return {
    kind: 'sheets',
    ext,
    mime: ALLOWED_MIME_BY_EXT[ext],
    sheets,
  };
}

function extractLegacyDocReadableText(buffer: Buffer): string | null {
  try {
    const container = XLSX.CFB.read(buffer, { type: 'buffer' });
    const wordEntry = XLSX.CFB.find(container, 'WordDocument');
    const source = wordEntry?.content ? Buffer.from(wordEntry.content) : buffer;

    const asciiRuns = source.toString('latin1').match(/[A-Za-z0-9 ,.;:()\-_/]{12,}/g) ?? [];
    const cleaned = asciiRuns
      .map((run) => run.trim())
      .filter((run) => /[A-Za-z]{3,}/.test(run) && !/^(Microsoft|Word\.Document|Root Entry)$/i.test(run));

    if (cleaned.length === 0) {
      return null;
    }
    return cleaned.slice(0, 40).join('\n').slice(0, 4000);
  } catch {
    return null;
  }
}

/**
 * Converts a decrypted document buffer into an XSS-safe Option 1A preview payload for the in-app viewer.
 */
export async function buildSafePreviewPayload(
  buffer: Buffer,
  ext: AllowedExt
): Promise<PreviewPayload> {
  switch (ext) {
    case 'pdf':
    case 'jpg':
    case 'png':
      return {
        kind: 'binary',
        ext,
        mime: ALLOWED_MIME_BY_EXT[ext],
        base64: buffer.toString('base64'),
        byteLength: buffer.length,
      };

    case 'docx': {
      const converted = await mammoth.convertToHtml({ buffer });
      return {
        kind: 'html',
        ext: 'docx',
        mime: ALLOWED_MIME_BY_EXT.docx,
        html: sanitizePreviewHtml(converted.value),
        messages: converted.messages.map((m) => m.message),
      };
    }

    case 'xls':
    case 'xlsx':
      return parseSpreadsheetPreview(buffer, ext);

    case 'doc':
      return {
        kind: 'fallback',
        ext: 'doc',
        mime: ALLOWED_MIME_BY_EXT.doc,
        extractedText: extractLegacyDocReadableText(buffer),
        message:
          'ไฟล์ Word รูปแบบเก่า (.doc) ไม่สามารถแสดงตัวอย่างรูปแบบเต็มในระบบได้ กรุณาดาวน์โหลดไฟล์ต้นฉบับ (หากได้รับสิทธิ์) หรืออัปโหลดเป็นไฟล์ .docx / .pdf',
      };
  }
}
