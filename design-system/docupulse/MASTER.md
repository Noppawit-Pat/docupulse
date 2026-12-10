# DocuPulse Design System — Clinical Swiss Precision & Impeccable Craft

> Source of truth derived from `ui-ux-pro-max` (`--design-system --density 7` App Shell) + `impeccable` (`Operate` mode craft floor, `audit`, `harden`) + Bilingual **TH / EN** architecture.

---

## 1. Visual Direction & Architectural Pattern

- **Product Identity:** DocuPulse — *Quality Document Control System* for Medical Laboratories (`TH` default + instant `EN` switcher)
- **Pattern:** **App Shell (`Density 7`)** — Collapsible Navigation Rail + Frosted Sticky Command Bar + Filterable Data Tables + Detail Workspace Panels
- **Visual Style:** **Clinical Swiss Precision** — Crisp `1px` full borders, solid high-contrast workspace cards, with **Purposeful Blur** (`backdrop-filter: blur(16px)`) reserved strictly for sticky navigation bars, dropdown menus, mobile dock, and modal overlays.
- **Impeccable Craft Rules:**
  - **Zero One-Sided Borders on Rounded Boxes:** Never use `border-l-4` or `border-t-2` on rounded cards (`rounded-xl`/`rounded-2xl`); use full `1px` semantic borders + tinted leading icon containers or status pills.
  - **Zero Decorative Eyebrow Kickers:** Headings (`<h1>`) lead directly with integrated metadata badges and concise operational descriptions.
  - **Intentional Reduced Motion:** Disable continuous shimmer/lift motion under `prefers-reduced-motion: reduce` while keeping fast 120ms color/opacity state feedback.
  - **Browser Surfaces:** Themed `caret-color`, `::selection`, `text-underline-offset`, custom scrollbars, `:focus-visible`, and `.dp-tabular` numerals.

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
| `--dp-danger` / `--dp-danger-soft` | `#BE185D` / `rgba(195, 43, 131, 0.10)` | Destructive / rejection / alert tokens |
| `--dp-warning` / `--dp-warning-soft` | `#B45309` / `rgba(245, 158, 11, 0.12)` | Review warning tokens |
| `--dp-info` / `--dp-info-soft` | `#1D4ED8` / `rgba(37, 99, 235, 0.10)` | Info tokens |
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
| `--dp-danger` / `--dp-danger-soft` | `#F7B7D4` / `rgba(195, 43, 131, 0.22)` | Dark mode alert tokens |
| `--dp-table-header` | `#13243B` | Sticky table header |
| `--dp-table-row-hover` | `rgba(45, 212, 191, 0.06)` | Table row hover tint |

---

## 3. Bilingual EN / TH System (`LanguageProvider` + `LanguageSwitcher`)

- **Default Locale:** `th` (`lang="th"`, persisted in `localStorage` key `docupulse-locale` and pre-hydrated via `public/theme-init.js` before React mount).
- **Toggle Control:** `<LanguageSwitcher />` (`data-testid="language-switcher"`) available in Top Command Bar, Mobile Drawer, `LoginPage`, and `ChangePasswordPage`.
- **Taxonomy & Dates:** `src/lib/i18n.ts` translates all 9 statuses, 6 document types, built-in roles, 22 RBAC permissions, workflow/audit action labels, and calendar month/weekday grids; flexible layouts accommodate both Thai and English label widths cleanly without clipping.

---

## 4. Typography & Accessibility Contract

- **Font Stack:** `'Manrope', 'IBM Plex Sans Thai', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` (100% self-hosted in `public/fonts/`)
- **Minimum Font Floor:** **12px (`text-xs`)** across all labels, badges, metadata, table headers, and captions
- **Numeric Precision:** `.dp-tabular` (`font-variant-numeric: tabular-nums`) on document codes, revisions, dates, KPI counts, and pagination totals
- **Base Line Height:** `html, body { line-height: 1.35; }`
- **Keyboard & Focus:** Global `:focus-visible`, Skip Link `#main-content`, `scroll-padding-top: 84px`, modal opener focus restoration, `cursor: pointer; touch-action: manipulation;`.
- **Brand Purity:** Maintain 100% DocuPulse clinical identity across all UI, tokens, and documentation.
