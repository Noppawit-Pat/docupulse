# DocuPulse Design System — Clinical Swiss Precision

> Source of truth derived from `ui-ux-pro-max` (`--design-system --density 7` App Shell + Healthcare Laboratory Trust Teal/Navy + WCAG 2.2 AA Accessibility Baseline).

---

## 1. Visual Direction & Architectural Pattern

- **Product Identity:** DocuPulse — *Quality Document Control System* สำหรับห้องปฏิบัติการทางการแพทย์
- **Pattern:** **App Shell (`Density 7`)** — Collapsible Navigation Rail + Frosted Sticky Command Bar + Filterable Data Tables + Detail Workspace Panels
- **Visual Style:** **Clinical Swiss Precision** — Crisp `1px` borders, solid high-contrast workspace cards (optimizing scan speed, keyboard navigation, and tabular data density), with **Purposeful Blur** (`backdrop-filter: blur(16px)`) reserved strictly for sticky navigation bars, dropdown menus, mobile dock, and modal overlays.
- **Border Radius Hierarchy:**
  - Workspace cards, dialogs, banners: `rounded-2xl` (`16px`)
  - Compact controls, inputs, buttons, table rows: `rounded-xl` (`12px`)
  - Badges, status pills, keyboard hints: `rounded-full` / `rounded-lg`

---

## 2. Semantic Color Tokens (WCAG AA 4.5:1+ Light & Dark)

### Light Mode (Default)
| Token | Value | Role |
|---|---|---|
| `--dp-canvas-base` | `#F5F8FC` | Clinical light canvas |
| `--dp-glass-bg` | `#FFFFFF` | Crisp solid workspace card |
| `--dp-glass-elevated` | `rgba(255, 255, 255, 0.94)` | Elevated modal / dropdown / dock surface (with blur) |
| `--dp-glass-subtle` | `#F8FAFC` | Recessed card / secondary control surface |
| `--dp-glass-border` | `#DCE4EE` | Standard 1px structural border |
| `--dp-glass-border-strong` | `#C5D3E3` | Emphasized divider / control border |
| `--dp-text-primary` | `#0F2744` | Primary headings & high-emphasis text |
| `--dp-text-secondary` | `#334155` | Body prose & table cells |
| `--dp-text-muted` | `#475569` | Captions, metadata, labels |
| `--dp-accent` | `#0D9488` | Medical Teal primary accent |
| `--dp-accent-strong` | `#0F766E` | High-contrast teal text/hover |
| `--dp-focus-ring` | `#0D9488` | Keyboard `:focus-visible` indicator |
| `--dp-magenta` | `#BE185D` / `#C32B83` | Urgent alerts / destructive / rejection states |
| `--dp-table-header` | `#F1F5F9` | Sticky data table header background |
| `--dp-table-row-hover` | `#F8FAFC` | Table row hover layer |

### Dark Mode
| Token | Value | Role |
|---|---|---|
| `--dp-canvas-base` | `#07111F` | Deep clinical navy canvas |
| `--dp-glass-bg` | `#0E1C2F` | Crisp dark card surface |
| `--dp-glass-elevated` | `rgba(14, 28, 47, 0.94)` | Elevated modal / dropdown / dock surface (with blur) |
| `--dp-glass-subtle` | `#13243B` | Recessed panel / secondary surface |
| `--dp-glass-border` | `rgba(148, 179, 209, 0.16)` | Subtle hairline divider |
| `--dp-glass-border-strong` | `rgba(148, 179, 209, 0.28)` | Emphasized border |
| `--dp-text-primary` | `#F8FAFC` | High-contrast foreground |
| `--dp-text-secondary` | `#E2E8F0` | Body & table content |
| `--dp-text-muted` | `#94A3B8` | Muted metadata & placeholders |
| `--dp-accent` | `#14B8A6` | Bright clinical teal |
| `--dp-accent-strong` | `#2DD4BF` | High-contrast dark-mode teal text |
| `--dp-focus-ring` | `#2DD4BF` | High-visibility dark-mode focus ring |
| `--dp-table-header` | `#13243B` | Sticky table header |
| `--dp-table-row-hover` | `rgba(45, 212, 191, 0.06)` | Table row hover tint |

---

## 3. Typography & Readability

- **Font Stack:** `'Manrope', 'IBM Plex Sans Thai', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` (100% self-hosted in `public/fonts/`)
- **Minimum Font Floor:** **12px (`text-xs`)** across all labels, badges, metadata, table headers, and captions (zero `<12px` micro text)
- **Numeric Precision:** `.dp-tabular` (`font-variant-numeric: tabular-nums`) on document codes, revisions, Thai Buddhist Era (`DD/MM/BBBB`) dates, KPI counts, and pagination totals
- **Base Line Height:** `html, body { line-height: 1.35; }` (with `leading-relaxed` on multi-line prose)

---

## 4. Accessibility & Interaction Contract

1. **Keyboard Focus (`:focus-visible`):** `2px solid var(--dp-focus-ring)` with `outline-offset: 2px` on all interactive controls (`a`, `button`, `input`, `select`, `textarea`, `summary`, `[tabindex]`).
2. **Skip Link & Landmark:** First focusable element in `AppShell` is `<a href="#main-content" className="dp-skip-link">ข้ามไปยังเนื้อหาหลัก</a>`, jumping to `<main id="main-content" tabIndex={-1}>`.
3. **Focus Not Obscured:** `html { scroll-padding-top: 84px; scroll-padding-bottom: 96px; }` prevents sticky header or mobile bottom dock from covering focused elements.
4. **Pointer & Touch Ergonomics:** Global `cursor: pointer; touch-action: manipulation;` on interactive controls, `min-h-dvh` viewport sizing, `>=44px` mobile dock/touch spacing.
5. **Dialog Focus Discipline:** Modals (`GlobalSearchModal`, `ChangePasswordModal`, Quick Manual modal) capture opener `document.activeElement`, trap/contain keyboard escape, and restore focus to the opener upon close.
6. **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` disables shimmer animations and collapses transitions.
7. **Brand Purity:** Maintain 100% DocuPulse clinical identity across all UI, tokens, and documentation.
