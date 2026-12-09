#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument } from 'pdf-lib';

const ROOT = process.cwd();
const FONTS_DIR = path.join(ROOT, 'public', 'fonts');
const DOCS_DIR = path.join(ROOT, 'docs');

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findHeadlessBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find Chrome or Microsoft Edge executable for headless PDF export.');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugifyHeading(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

function formatInline(raw) {
  const codeTokens = [];
  let text = String(raw).replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Preserve intentional <br> tags in Markdown tables before HTML-escaping
  text = text.replace(/<br\s*\/?>/gi, '\u0000BR\u0000');

  const linkTokens = [];
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const idx = linkTokens.length;
    const cleanLabel = label.replace(/\*\*/g, '');
    if (href.startsWith('#')) {
      linkTokens.push(`<a class="doc-link" href="${escapeHtml(href)}">${escapeHtml(cleanLabel)}</a>`);
    } else if (/^https?:\/\//i.test(href)) {
      linkTokens.push(`<a class="doc-link" href="${escapeHtml(href)}">${escapeHtml(cleanLabel)}</a>`);
    } else {
      linkTokens.push(`<span class="doc-ref">${escapeHtml(cleanLabel)}</span>`);
    }
    return `\u0000LINK${idx}\u0000`;
  });

  text = escapeHtml(text);

  // Bold and italic (avoid underscore italics inside identifiers)
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[\s(>])\*([^*\n]+)\*(?=[\s).,;:<]|$)/g, '$1<em>$2</em>');

  text = text.replace(/\u0000BR\u0000/g, '<br>');
  text = text.replace(/\u0000LINK(\d+)\u0000/g, (_, i) => linkTokens[Number(i)]);
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeTokens[Number(i)]);
  return text;
}

function renderWorkflowSvg() {
  return `
<div class="diagram-card">
  <div class="diagram-title">แผนภาพวงจรชีวิตเอกสาร 9 สถานะ (DocuPulse Workflow)</div>
  <svg viewBox="0 0 820 225" width="100%" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="แผนภาพวงจรชีวิตเอกสาร 9 สถานะ">
    <defs>
      <marker id="arrow-main" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#39516E"/>
      </marker>
      <marker id="arrow-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#C32B83"/>
      </marker>
      <marker id="arrow-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#12A6A0"/>
      </marker>
    </defs>

    <!-- Row 1: DRAFT -> PENDING_REVIEW -> REVIEWED -> PENDING_APPROVED -> APPROVED -->
    <rect x="12" y="22" width="122" height="44" rx="10" fill="#E8EDF2" stroke="#142B46" stroke-width="1.4"/>
    <text x="73" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="#142B46">1. ฉบับร่าง</text>
    <text x="73" y="56" text-anchor="middle" font-size="9.5" fill="#39516E">DRAFT</text>

    <line x1="134" y1="44" x2="174" y2="44" stroke="#39516E" stroke-width="1.4" marker-end="url(#arrow-main)"/>
    <text x="154" y="36" text-anchor="middle" font-size="8.5" fill="#5C738D">ส่งทบทวน</text>

    <rect x="176" y="22" width="126" height="44" rx="10" fill="#FEF3C7" stroke="#D97706" stroke-width="1.4"/>
    <text x="239" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="#92400E">2. รอทบทวน</text>
    <text x="239" y="56" text-anchor="middle" font-size="9.5" fill="#92400E">PENDING_REVIEW</text>

    <line x1="302" y1="44" x2="342" y2="44" stroke="#39516E" stroke-width="1.4" marker-end="url(#arrow-main)"/>
    <text x="322" y="36" text-anchor="middle" font-size="8.5" fill="#5C738D">ผ่าน</text>

    <rect x="344" y="22" width="122" height="44" rx="10" fill="#DBEAFE" stroke="#2E6BC6" stroke-width="1.4"/>
    <text x="405" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="#1E40AF">3. ทบทวนแล้ว</text>
    <text x="405" y="56" text-anchor="middle" font-size="9.5" fill="#2E6BC6">REVIEWED</text>

    <line x1="466" y1="44" x2="506" y2="44" stroke="#39516E" stroke-width="1.4" marker-end="url(#arrow-main)"/>
    <text x="486" y="36" text-anchor="middle" font-size="8.5" fill="#5C738D">ส่งอนุมัติ</text>

    <rect x="508" y="22" width="134" height="44" rx="10" fill="#FCE7F3" stroke="#C32B83" stroke-width="1.4"/>
    <text x="575" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="#9D174D">4. รออนุมัติ</text>
    <text x="575" y="56" text-anchor="middle" font-size="9.5" fill="#C32B83">PENDING_APPROVED</text>

    <line x1="642" y1="44" x2="682" y2="44" stroke="#39516E" stroke-width="1.4" marker-end="url(#arrow-main)"/>
    <text x="662" y="36" text-anchor="middle" font-size="8.5" fill="#5C738D">อนุมัติ</text>

    <rect x="684" y="22" width="124" height="44" rx="10" fill="#CCFBF1" stroke="#0B8E8E" stroke-width="1.4"/>
    <text x="746" y="40" text-anchor="middle" font-size="11" font-weight="700" fill="#0B8E8E">5. อนุมัติแล้ว</text>
    <text x="746" y="56" text-anchor="middle" font-size="9.5" fill="#0B8E8E">APPROVED</text>

    <!-- REJECTED loop -->
    <path d="M 239 66 L 239 102 L 326 102" fill="none" stroke="#C32B83" stroke-width="1.3" marker-end="url(#arrow-pink)"/>
    <text x="275" y="96" text-anchor="middle" font-size="8.5" fill="#C32B83">ตีกลับแก้ไข</text>

    <path d="M 575 66 L 575 102 L 490 102" fill="none" stroke="#C32B83" stroke-width="1.3" marker-end="url(#arrow-pink)"/>
    <text x="532" y="96" text-anchor="middle" font-size="8.5" fill="#C32B83">ไม่อนุมัติ / ตีกลับ</text>

    <rect x="328" y="82" width="160" height="40" rx="10" fill="#FFF1F7" stroke="#C32B83" stroke-width="1.5"/>
    <text x="408" y="99" text-anchor="middle" font-size="11" font-weight="700" fill="#C32B83">7. ตีกลับแก้ไข</text>
    <text x="408" y="114" text-anchor="middle" font-size="9.5" fill="#C32B83">REJECTED</text>

    <path d="M 328 102 L 73 102 L 73 68" fill="none" stroke="#C32B83" stroke-width="1.3" stroke-dasharray="4 3" marker-end="url(#arrow-pink)"/>
    <text x="165" y="96" text-anchor="middle" font-size="8.5" fill="#C32B83">นำกลับเป็นร่าง</text>

    <!-- Vertical drop from APPROVED down to ACTIVE -->
    <path d="M 746 66 L 746 146" fill="none" stroke="#12A6A0" stroke-width="1.6" marker-end="url(#arrow-teal)"/>
    <text x="774" y="112" text-anchor="middle" font-size="8.5" font-weight="600" fill="#0B8E8E">ประกาศใช้</text>

    <!-- Row 3 (bottom right to left): ACTIVE -> CANCELLED -> DESTROYED -->
    <rect x="668" y="148" width="140" height="46" rx="10" fill="#12A6A0" stroke="#0B8E8E" stroke-width="1.6"/>
    <text x="738" y="167" text-anchor="middle" font-size="11.5" font-weight="700" fill="#FFFFFF">6. ใช้งาน (ACTIVE)</text>
    <text x="738" y="183" text-anchor="middle" font-size="9" fill="#E6FFFA">ACTIVE (Rev ปัจจุบัน)</text>

    <!-- Create Revision dashed arrow back to DRAFT -->
    <path d="M 738 194 L 738 214 L 42 214 L 42 68" fill="none" stroke="#12A6A0" stroke-width="1.3" stroke-dasharray="5 3" marker-end="url(#arrow-teal)"/>
    <text x="390" y="209" text-anchor="middle" font-size="8.5" font-weight="600" fill="#0B8E8E">สร้าง Revision ใหม่ (สร้างฉบับร่าง Rev ถัดไป โดยฉบับเดิมยัง ACTIVE จนกว่าจะประกาศใช้ฉบับใหม่)</text>

    <line x1="668" y1="171" x2="554" y2="171" stroke="#39516E" stroke-width="1.4" marker-end="url(#arrow-main)"/>
    <text x="611" y="162" text-anchor="middle" font-size="8.5" fill="#5C738D">ยกเลิก / Rev ใหม่</text>

    <rect x="408" y="148" width="144" height="46" rx="10" fill="#E8EDF2" stroke="#39516E" stroke-width="1.4"/>
    <text x="480" y="167" text-anchor="middle" font-size="11" font-weight="700" fill="#142B46">8. ยกเลิก</text>
    <text x="480" y="183" text-anchor="middle" font-size="9.5" fill="#39516E">CANCELLED</text>

    <line x1="408" y1="171" x2="318" y2="171" stroke="#39516E" stroke-width="1.4" marker-end="url(#arrow-main)"/>
    <text x="363" y="162" text-anchor="middle" font-size="8.5" fill="#5C738D">ครบอายุจัดเก็บ</text>

    <rect x="172" y="148" width="144" height="46" rx="10" fill="#142B46" stroke="#C32B83" stroke-width="1.5"/>
    <text x="244" y="167" text-anchor="middle" font-size="11" font-weight="700" fill="#FFFFFF">9. ทำลายแล้ว</text>
    <text x="244" y="183" text-anchor="middle" font-size="9.5" fill="#F7B7D4">DESTROYED (ลบไฟล์ถาวร)</text>
  </svg>
</div>`;
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseListBlock(lines, startIdx) {
  const orderedMatch = /^(\s*)(\d+)\.\s+(.*)$/.exec(lines[startIdx]);
  const bulletMatch = /^(\s*)-\s+(.*)$/.exec(lines[startIdx]);
  if (!orderedMatch && !bulletMatch) return null;

  const isOrdered = Boolean(orderedMatch);
  const baseIndent = (orderedMatch ? orderedMatch[1] : bulletMatch[1]).length;
  const items = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Check if next non-blank line continues same list level or nested
      let look = i + 1;
      while (look < lines.length && !lines[look].trim()) look++;
      if (look < lines.length) {
        const nextLine = lines[look];
        const samePattern = isOrdered
          ? new RegExp(`^\\s{${baseIndent}}\\d+\\.\\s+`)
          : new RegExp(`^\\s{${baseIndent}}-\\s+`);
        if (samePattern.test(nextLine)) {
          i = look;
          continue;
        }
      }
      break;
    }

    const match = isOrdered
      ? /^(\s*)(\d+)\.\s+(.*)$/.exec(line)
      : /^(\s*)-\s+(.*)$/.exec(line);
    if (!match) break;

    const indent = match[1].length;
    if (indent < baseIndent) break;

    if (indent > baseIndent) {
      if (items.length === 0) break;
      const sub = parseListBlock(lines, i);
      if (sub) {
        items[items.length - 1].subHtml.push(sub.html);
        i = sub.nextIdx;
        continue;
      }
      break;
    }

    let content = match[isOrdered ? 3 : 2];
    let isTask = false;
    let checked = false;
    const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(content);
    if (taskMatch) {
      isTask = true;
      checked = taskMatch[1].toLowerCase() === 'x';
      content = taskMatch[2];
    }

    items.push({ content, isTask, checked, subHtml: [] });
    i++;

    // Consume indented continuation lines (or nested sublists) belonging to this list item
    while (i < lines.length) {
      const subLine = lines[i];
      if (!subLine.trim()) break;
      const nestedOrdered = /^(\s*)(\d+)\.\s+/.exec(subLine);
      const nestedBullet = /^(\s*)-\s+/.exec(subLine);
      if (nestedOrdered || nestedBullet) {
        const subIndent = (nestedOrdered ? nestedOrdered[1] : nestedBullet[1]).length;
        if (subIndent > baseIndent) {
          const sub = parseListBlock(lines, i);
          if (sub) {
            items[items.length - 1].subHtml.push(sub.html);
            i = sub.nextIdx;
            continue;
          }
        }
        break;
      }
      // Continuation text indented >= baseIndent + 2 (ignoring code blocks inside lists not used here except wrapped text)
      if (/^\s{2,}\S/.test(subLine) && !subLine.trim().startsWith('```')) {
        items[items.length - 1].content += ' ' + subLine.trim();
        i++;
        continue;
      }
      break;
    }
  }

  const tag = isOrdered ? 'ol' : 'ul';
  const hasTasks = items.some((it) => it.isTask);
  const liHtml = items
    .map((it) => {
      if (it.isTask) {
        const box = `<span class="checkbox${it.checked ? ' checked' : ''}">${it.checked ? '✓' : ''}</span>`;
        return `<li class="task-item">${box}<span class="task-text">${formatInline(it.content)}</span>${it.subHtml.join('')}</li>`;
      }
      return `<li>${formatInline(it.content)}${it.subHtml.join('')}</li>`;
    })
    .join('\n');

  return {
    html: `<${tag}${hasTasks ? ' class="task-list"' : ''}>\n${liHtml}\n</${tag}>`,
    nextIdx: i,
  };
}

function markdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let title = '';
  let i = 0;

  // Capture leading H1 as document title
  if (lines[0]?.startsWith('# ')) {
    title = lines[0].slice(2).trim();
    i = 1;
  }

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      out.push('<hr class="section-divider" />');
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{2,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      const slug = slugifyHeading(text);
      out.push(`<h${level} id="${escapeHtml(slug)}">${formatInline(text)}</h${level}>`);
      i++;
      continue;
    }

    // Fenced code blocks & Mermaid
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      i++;
      const codeLines = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (lang === 'mermaid') {
        out.push(renderWorkflowSvg());
      } else {
        out.push(
          `<pre class="code-block"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`
        );
      }
      continue;
    }

    // Blockquotes (callout boxes)
    if (trimmed.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      const combined = quoteLines.join(' ');
      const isWarning = /คำเตือน|สำคัญ/.test(combined);
      out.push(
        `<blockquote class="callout${isWarning ? ' callout-warn' : ''}">${formatInline(combined)}</blockquote>`
      );
      continue;
    }

    // Tables
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && !lines[i].trim().startsWith('>')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const isMatrix = headers.length >= 6;
      const thHtml = headers.map((h) => `<th>${formatInline(h)}</th>`).join('');
      const trHtml = rows
        .map((row) => {
          const cells = headers.map((_, colIdx) => {
            const cell = row[colIdx] ?? '';
            const cls =
              cell === '✅'
                ? ' class="center check-yes"'
                : cell === '—'
                  ? ' class="center check-no"'
                  : isMatrix && colIdx >= 3
                    ? ' class="center"'
                    : '';
            return `<td${cls}>${formatInline(cell)}</td>`;
          });
          return `<tr>${cells.join('')}</tr>`;
        })
        .join('\n');

      out.push(
        `<table class="doc-table${isMatrix ? ' matrix-table' : ''}"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>`
      );
      continue;
    }

    // Lists
    const listParsed = parseListBlock(lines, i);
    if (listParsed) {
      out.push(listParsed.html);
      i = listParsed.nextIdx;
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (i < lines.length) {
      const pLine = lines[i];
      const pTrim = pLine.trim();
      if (
        !pTrim ||
        /^---+$/.test(pTrim) ||
        /^#{1,4}\s+/.test(pTrim) ||
        pTrim.startsWith('```') ||
        pTrim.startsWith('>') ||
        /^\s*(?:-|\d+\.)\s+/.test(pLine) ||
        (pTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(pTrim);
      i++;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${formatInline(paraLines.join(' '))}</p>`);
    }
  }

  return { title, bodyHtml: out.join('\n') };
}

function buildFontFaceCss() {
  const fontSpecs = [
    { family: 'IBM Plex Sans Thai', file: 'IBMPlexSansThai-Regular.woff2', weight: 400 },
    { family: 'IBM Plex Sans Thai', file: 'IBMPlexSansThai-Medium.woff2', weight: 500 },
    { family: 'IBM Plex Sans Thai', file: 'IBMPlexSansThai-SemiBold.woff2', weight: 600 },
    { family: 'IBM Plex Sans Thai', file: 'IBMPlexSansThai-Bold.woff2', weight: 700 },
    { family: 'Manrope', file: 'Manrope-Regular.woff2', weight: 400 },
    { family: 'Manrope', file: 'Manrope-Medium.woff2', weight: 500 },
    { family: 'Manrope', file: 'Manrope-SemiBold.woff2', weight: 600 },
    { family: 'Manrope', file: 'Manrope-Bold.woff2', weight: 700 },
    { family: 'Manrope', file: 'Manrope-ExtraBold.woff2', weight: 800 },
  ];

  return fontSpecs
    .map(({ family, file, weight }) => {
      const fontPath = path.join(FONTS_DIR, file);
      if (!existsSync(fontPath)) {
        throw new Error(`Missing bundled font: ${fontPath}`);
      }
      const b64 = readFileSync(fontPath).toString('base64');
      return `@font-face {
  font-family: '${family}';
  src: url('data:font/woff2;base64,${b64}') format('woff2');
  font-weight: ${weight};
  font-style: normal;
}`;
    })
    .join('\n');
}

function buildDocumentHtml({ title, subtitle, badge, runningFooterTitle, bodyHtml, fontCss }) {
  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
${fontCss}

@page {
  size: A4 portrait;
  margin: 15mm 13mm 17mm 13mm;
  @bottom-left {
    content: "${escapeHtml(runningFooterTitle)}";
    font-family: 'Manrope', 'IBM Plex Sans Thai', sans-serif;
    font-size: 8pt;
    color: #5C738D;
  }
  @bottom-right {
    content: "หน้า " counter(page) " / " counter(pages);
    font-family: 'Manrope', 'IBM Plex Sans Thai', sans-serif;
    font-size: 8pt;
    font-weight: 600;
    color: #39516E;
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 0;
  font-family: 'Manrope', 'IBM Plex Sans Thai', sans-serif;
  font-size: 9.6pt;
  line-height: 1.48;
  color: #142B46;
  background: #FFFFFF;
}

.hero-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 16px 18px;
  border-radius: 14px;
  background: linear-gradient(135deg, #F4F8FF 0%, #E8F4F6 100%);
  border: 1px solid #C6D5E6;
  border-top: 4px solid #12A6A0;
  margin-bottom: 14px;
}

.hero-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.hero-titles h1 {
  margin: 0;
  font-size: 13.6pt;
  font-weight: 800;
  line-height: 1.25;
  color: #142B46;
}

.hero-sub {
  margin-top: 3px;
  font-size: 9pt;
  color: #39516E;
}

.hero-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  flex-shrink: 0;
}

.badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 8.2pt;
  font-weight: 700;
  background: #12A6A0;
  color: #FFFFFF;
}

.meta-date {
  font-size: 8pt;
  font-weight: 600;
  color: #39516E;
}

h2 {
  margin: 16px 0 7px 0;
  padding: 5px 10px;
  font-size: 11.6pt;
  font-weight: 700;
  color: #142B46;
  background: #EEF4FA;
  border-left: 4px solid #12A6A0;
  border-radius: 0 8px 8px 0;
  break-after: avoid;
  page-break-after: avoid;
}

h3 {
  margin: 12px 0 5px 0;
  font-size: 10.2pt;
  font-weight: 700;
  color: #0B8E8E;
  break-after: avoid;
  page-break-after: avoid;
}

p {
  margin: 0 0 7px 0;
}

ul, ol {
  margin: 4px 0 9px 0;
  padding-left: 20px;
}

li {
  margin-bottom: 3.5px;
}

li > ul, li > ol {
  margin-top: 3px;
  margin-bottom: 3px;
}

ul.task-list {
  list-style: none;
  padding-left: 4px;
}

li.task-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 5px;
}

.checkbox {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
  margin-top: 2.5px;
  border: 1.4px solid #12A6A0;
  border-radius: 3px;
  flex-shrink: 0;
  font-size: 9pt;
  background: #FFFFFF;
}

.section-divider {
  border: 0;
  border-top: 1px solid #DCE5EF;
  margin: 10px 0;
}

code {
  font-family: 'Manrope', 'IBM Plex Sans Thai', monospace;
  font-size: 8.5pt;
  padding: 1px 4px;
  border-radius: 4px;
  background: #EEF4FA;
  color: #0B8E8E;
  border: 1px solid #DCE5EF;
  overflow-wrap: break-word;
  word-break: normal;
}

pre.code-block {
  margin: 6px 0 10px 0;
  padding: 8px 11px;
  border-radius: 8px;
  background: #F4F8FF;
  border: 1px solid #CEDAE8;
  font-size: 8.4pt;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
  break-inside: avoid;
}

pre.code-block code {
  padding: 0;
  border: 0;
  background: transparent;
  color: #142B46;
  font-size: inherit;
}

blockquote.callout {
  margin: 7px 0 10px 0;
  padding: 8px 12px;
  border-radius: 8px;
  background: #EEF4FA;
  border-left: 4px solid #2E6BC6;
  color: #142B46;
  font-size: 9pt;
  break-inside: avoid;
}

blockquote.callout-warn {
  background: #FDF2F8;
  border-left-color: #C32B83;
  color: #142B46;
}

table.doc-table {
  width: 100%;
  border-collapse: collapse;
  margin: 7px 0 11px 0;
  font-size: 8.8pt;
}

table.doc-table thead {
  display: table-header-group;
}

table.doc-table tr {
  break-inside: avoid;
  page-break-inside: avoid;
}

table.doc-table th {
  background: #142B46;
  color: #FFFFFF;
  font-weight: 700;
  text-align: left;
  padding: 6px 7px;
  border: 1px solid #142B46;
}

table.doc-table td {
  padding: 5px 7px;
  border: 1px solid #DCE5EF;
  vertical-align: top;
}

table.doc-table tbody tr:nth-child(even) td {
  background: #F8FBFF;
}

table.doc-table td:first-child {
  overflow-wrap: break-word;
  word-break: normal;
}

table.doc-table td.center,
table.matrix-table th:nth-child(n+4) {
  text-align: center;
}

table.matrix-table {
  font-size: 7.5pt;
  table-layout: fixed;
}

table.matrix-table th,
table.matrix-table td {
  padding: 4px 4px;
  overflow-wrap: break-word;
  word-break: normal;
}

table.matrix-table th:nth-child(n+4) {
  font-size: 6.6pt;
  white-space: nowrap;
}

table.matrix-table th:nth-child(1),
table.matrix-table td:nth-child(1) {
  width: 12%;
}

table.matrix-table th:nth-child(2),
table.matrix-table td:nth-child(2) {
  width: 24%;
}

table.matrix-table th:nth-child(3),
table.matrix-table td:nth-child(3) {
  width: 24%;
}

table.matrix-table th:nth-child(4),
table.matrix-table td:nth-child(4) {
  width: 7%;
}

table.matrix-table th:nth-child(5),
table.matrix-table td:nth-child(5) {
  width: 10%;
}

table.matrix-table th:nth-child(6),
table.matrix-table td:nth-child(6) {
  width: 15.5%;
}

table.matrix-table th:nth-child(7),
table.matrix-table td:nth-child(7) {
  width: 7.5%;
}

table.matrix-table td:nth-child(2) code {
  font-size: 6.9pt;
  white-space: nowrap;
}

td.check-yes {
  color: #0B8E8E;
  font-weight: 700;
}

td.check-no {
  color: #9DB2C7;
}

.diagram-card {
  margin: 8px 0 12px 0;
  padding: 10px 10px 6px 10px;
  border-radius: 10px;
  border: 1px solid #C6D5E6;
  background: #FAFCFF;
  break-inside: avoid;
}

.diagram-title {
  font-size: 8.8pt;
  font-weight: 700;
  color: #142B46;
  margin-bottom: 6px;
}

a.doc-link {
  color: #0B8E8E;
  text-decoration: none;
  font-weight: 600;
}

span.doc-ref {
  font-weight: 600;
  color: #2E6BC6;
}
</style>
</head>
<body>
  <header class="hero-banner">
    <div class="hero-brand">
      <svg viewBox="0 0 40 40" width="44" height="44" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="1.5" y="1.5" width="37" height="37" rx="10" fill="#142B46" />
        <rect x="1.5" y="1.5" width="37" height="37" rx="10" stroke="#28C8C8" stroke-opacity="0.35" stroke-width="1.2" />
        <path d="M12.5 8.5H23.2L28.5 13.8V29.5C28.5 30.6046 27.6046 31.5 26.5 31.5H12.5C11.3954 31.5 10.5 30.6046 10.5 29.5V10.5C10.5 9.39543 11.3954 8.5 12.5 8.5Z" stroke="#E8EDF2" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M23 8.5V14H28.5" stroke="#E8EDF2" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M13 21.5H16.2L18 17.3L20.4 25.5L22.5 19.6L24 21.5H26.4" stroke="#28C8C8" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="26.5" cy="21.5" r="2.1" fill="#C32B83" />
      </svg>
      <div class="hero-titles">
        <h1>${escapeHtml(title)}</h1>
        <div class="hero-sub">${escapeHtml(subtitle)}</div>
      </div>
    </div>
    <div class="hero-meta">
      <span class="badge">${escapeHtml(badge)}</span>
      <span class="meta-date">วันที่เผยแพร่ 09/12/2569 (พ.ศ.)</span>
    </div>
  </header>

  <main>
    ${bodyHtml}
  </main>
</body>
</html>`;
}

async function renderManualPdf({
  browserPath,
  tmpDir,
  fontCss,
  mdFile,
  pdfFile,
  subtitle,
  badge,
  runningFooterTitle,
}) {
  const mdPath = path.join(DOCS_DIR, mdFile);
  const pdfPath = path.join(DOCS_DIR, pdfFile);
  const htmlPath = path.join(tmpDir, `${path.basename(mdFile, '.md')}.html`);
  const profileDir = path.join(tmpDir, `profile-${path.basename(mdFile, '.md')}`);
  mkdirSync(profileDir, { recursive: true });

  const markdown = readFileSync(mdPath, 'utf8');
  const { title, bodyHtml } = markdownToHtml(markdown);
  const fullHtml = buildDocumentHtml({
    title: title || pdfFile,
    subtitle,
    badge,
    runningFooterTitle,
    bodyHtml,
    fontCss,
  });

  writeFileSync(htmlPath, fullHtml, 'utf8');

  execFileSync(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${profileDir}`,
      '--no-pdf-header-footer',
      `--print-to-pdf=${pdfPath}`,
      pathToFileURL(htmlPath).href,
    ],
    { stdio: 'pipe' }
  );

  const bytes = readFileSync(pdfPath);
  if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error(`Generated file is not a valid PDF: ${pdfPath}`);
  }
  const pdfDoc = await PDFDocument.load(bytes);
  return {
    pdfPath,
    pages: pdfDoc.getPageCount(),
    sizeBytes: bytes.length,
  };
}

async function main() {
  const browserPath = findHeadlessBrowser();
  const fontCss = buildFontFaceCss();
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'docupulse-manuals-'));

  try {
    const specs = [
      {
        mdFile: 'USER_MANUAL.md',
        pdfFile: 'DocuPulse-User-Manual.pdf',
        subtitle: 'Quality Document Control System สำหรับห้องปฏิบัติการทางการแพทย์',
        badge: 'ฉบับผู้ใช้งาน (User Manual)',
        runningFooterTitle: 'DocuPulse — คู่มือการใช้งาน (ฉบับผู้ใช้งาน)',
      },
      {
        mdFile: 'ADMIN_MANUAL.md',
        pdfFile: 'DocuPulse-Admin-Manual.pdf',
        subtitle: 'การบริหารผู้ใช้งาน RBAC นโยบายความปลอดภัย และดูแลระบบ',
        badge: 'ฉบับผู้ดูแลระบบ (Admin Manual)',
        runningFooterTitle: 'DocuPulse — คู่มือการใช้งาน (ฉบับผู้ดูแลระบบ)',
      },
    ];

    for (const spec of specs) {
      const result = await renderManualPdf({ browserPath, tmpDir, fontCss, ...spec });
      console.log(
        `Generated ${path.relative(ROOT, result.pdfPath)} (${result.pages} pages, ${result.sizeBytes} bytes)`
      );
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
