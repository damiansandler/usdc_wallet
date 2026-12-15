---
name: San Francisco Neofinance
colors:
  surface: '#faf8ff'
  surface-dim: '#d2d9f4'
  surface-bright: '#faf8ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f2f3ff'
  surface-container: '#eaedff'
  surface-container-high: '#e2e7ff'
  surface-container-highest: '#dae2fd'
  on-surface: '#131b2e'
  on-surface-variant: '#414752'
  inverse-surface: '#283044'
  inverse-on-surface: '#eef0ff'
  outline: '#717783'
  outline-variant: '#c1c6d3'
  surface-tint: '#005faf'
  primary: '#005caa'
  on-primary: '#ffffff'
  primary-container: '#2775ca'
  on-primary-container: '#fcfbff'
  inverse-primary: '#a5c8ff'
  secondary: '#3755c3'
  on-secondary: '#ffffff'
  secondary-container: '#708cfd'
  on-secondary-container: '#00217a'
  tertiary: '#006947'
  on-tertiary: '#ffffff'
  tertiary-container: '#00855b'
  on-tertiary-container: '#f4fff6'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#d4e3ff'
  primary-fixed-dim: '#a5c8ff'
  on-primary-fixed: '#001c3a'
  on-primary-fixed-variant: '#004786'
  secondary-fixed: '#dde1ff'
  secondary-fixed-dim: '#b8c4ff'
  on-secondary-fixed: '#001453'
  on-secondary-fixed-variant: '#173bab'
  tertiary-fixed: '#6ffbbe'
  tertiary-fixed-dim: '#4edea3'
  on-tertiary-fixed: '#002113'
  on-tertiary-fixed-variant: '#005236'
  background: '#faf8ff'
  on-background: '#131b2e'
  surface-variant: '#dae2fd'
typography:
  display:
    fontFamily: Geist
    fontSize: 48px
    fontWeight: '600'
    lineHeight: 56px
    letterSpacing: -0.03em
  display-mobile:
    fontFamily: Geist
    fontSize: 36px
    fontWeight: '600'
    lineHeight: 44px
    letterSpacing: -0.025em
  headline-lg:
    fontFamily: Geist
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Geist
    fontSize: 26px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Geist
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.015em
  headline-sm:
    fontFamily: Geist
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.01em
  body-lg:
    fontFamily: Geist
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
    letterSpacing: -0.005em
  body-md:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0em
  body-sm:
    fontFamily: Geist
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
    letterSpacing: 0.005em
  label-lg:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 20px
    letterSpacing: 0em
  label-md:
    fontFamily: Geist
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Geist
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.03em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1.5rem
  gutter-mobile: 1rem
  margin: 2rem
  margin-mobile: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

> Superseded by [ADR 0014](../../docs/adr/0014-visual-language-direction-b.md). Kept as history: the app no longer looks like this.

## Brand & Style
This design system defines a high-precision, light-mode Web3 and crypto experience tailored for a modern San Francisco fintech startup. It marries the institutional trustworthiness of Stripe with the playful, fluid clarity of consumer interfaces like Rainbow and Cash App.

The visual direction centers on **Refined Neo-Fintech**:
- Crisp, clinical base canvases (#FFFFFF, #F8FAFC) accented with engineered structural dividers (#E2E8F0).
- Pure slate typography delivering authoritative contrast without harsh pure-black artifacts.
- High-visibility USDC electric blue accents conveying digital liquidity, transaction confidence, and speed.
- Micro-tactile states, precise optical balance, and calm visual density, ensuring complex cryptographic assets, multi-chain states, and ledger records feel effortless, safe, and modern.

## Colors
The palette leverages a pristine, clinical light spectrum contrasted by deep marine slates and luminous signature blues:

- **Primary (`#2775CA`)**: Signature USDC blue. Reserved for decisive interactive triggers, active tab indicators, signature wallet actions, and primary flow completions.
- **Secondary (`#1E40AF`)**: Deep royal indigo. Used for hover states, focused interaction rings, cryptographic network badges, and high-emphasis anchor points.
- **Tertiary (`#10B981`)**: Mint emerald. Expressly reserved for positive delta tickers, transaction confirmations, and active staking yields.
- **Neutral (`#0F172A`)**: Deep marine slate. Anchors the type system. Never use `#000000` for text; this deep slate softens contrast while ensuring AA/AAA legibility.
- **Surface Roles**:
  - Base Canvas: `#FFFFFF`
  - Subtle Layer 1 (Containers, Recessed Panels): `#F8FAFC`
  - Subtle Layer 2 (Inputs, Hover fills, Segment tracks): `#F1F5F9`
  - Structural Borders: `#E2E8F0`
  - Secondary Slate Body: `#334155`
  - Tertiary Muted Slate: `#64748B`

## Typography
The system standardizes on **Geist** across all roles to achieve tabular precision, immaculate tracking, and geometric clarity. 

- Large balance totals and transaction numbers leverage tight negative tracking (`-0.02em` to `-0.03em`) to mimic executive financial terminals.
- Numerical readouts, wallet addresses, and gas estimations must enforce tabular figures (`font-variant-numeric: tabular-nums`) to prevent jitter during live streaming updates.
- Secondary descriptions utilize 400 weight in `#334155` or `#64748B`.
- Labels, transaction states, and protocol pills utilize 500 or 600 weight with slightly expanded tracking to maintain legibility at 11px and 12px.

## Layout & Spacing
The layout model employs a strict, modern 8pt grid with 4pt sub-divisions for atomic micro-components (chips, badges, and icon buttons).

- **Grid Philosophy**: A central-constrained fluid layout with a maximum desktop width of `1200px` for multi-column dashboards, collapsing to a single centered column (`440px` to `480px`) for standalone wallet extension modes, mobile web views, and focused signing dialogs.
- **Breakpoints**:
  - Mobile: `< 640px` (Single column, 1rem edge canvas margins, floating action sheets anchored to bottom).
  - Tablet: `640px - 1024px` (8-column grid, 1.5rem gutters, responsive sheet dialogs).
  - Desktop: `> 1024px` (12-column grid, 1.5rem gutters, 2rem section margins, dual-pane master-detail asset hierarchies).
- Spacing consistency dictates that related token rows use `space-sm` (8px), card container internal paddings use `space-md` or `space-lg` (16px / 24px), and structural workflow modules separate via `space-xl` (40px).

## Elevation & Depth
Depth is constructed through subtle tonal layering and multi-tiered ambient shadows rather than stark elevation jumps:

- **Surface Layering**: The primary foundation rests on `#FFFFFF`. Sub-sections, sidebar columns, and nested modules rely on `#F8FAFC`. Active states, selection backings, and inputs drop back into `#F1F5F9`.
- **Borders as First-Class Depth**: All elevated cards and surfaces incorporate a delicate `1px solid #E2E8F0` border to demarcate boundaries against bright daylight environments.
- **Ambient Shadows**: Shadows are cool, hyper-diffused, and subtly tinted with slate navy (`#0F172A`):
  - **Level 1 (Resting Cards, Asset Rows on Hover)**: `0 1px 3px 0 rgba(15, 23, 42, 0.04), 0 1px 2px -1px rgba(15, 23, 42, 0.04)`
  - **Level 2 (Interactive Floating Modules, Dropdowns)**: `0 4px 6px -1px rgba(15, 23, 42, 0.05), 0 2px 4px -2px rgba(15, 23, 42, 0.04)`
  - **Level 3 (Modal Drawers, Signing Overlays)**: `0 20px 25px -5px rgba(15, 23, 42, 0.07), 0 8px 10px -6px rgba(15, 23, 42, 0.04)`
- **Backdrop Blurs**: Fixed app headers, mobile action bars, and modal backdrops utilize `backdrop-filter: blur(12px)` over a `rgba(255, 255, 255, 0.82)` wash.

## Shapes
A unified rounded aesthetic reflects the friendly approachability of consumer fintech alongside the structural rigor of SaaS:

- Default controls, text inputs, buttons, and tokens: `0.5rem` (8px).
- Asset containers, summary cards, and modules: `1rem` (16px).
- Modals, action sheets, and elevated overlays: `1.5rem` (24px).
- Fully rounded pills (`9999px`) are strictly reserved for currency ticker tags, verification badges, token pair chips, and segmented control highlights.

## Components

### Buttons
- **Primary**: Solid background `#2775CA`, foreground `#FFFFFF`, border `transparent`. Hover transitions to `#1E40AF`. Active scale subtly depresses (`transform: scale(0.98)`).
- **Secondary / Subdued**: Background `#F1F5F9`, foreground `#0F172A`, border `1px solid #E2E8F0`. Hover uses `#E2E8F0`.
- **Ghost**: Background transparent, foreground `#334155`. Hover acquires `#F8FAFC`.
- Sizing: Standard height 40px (padding 0 16px); Compact height 32px (padding 0 12px); Large execution button 48px (full width across bottom sheets).

### Cards & Asset Tiles
- Background `#FFFFFF`, border `1px solid #E2E8F0`, corner radius `1rem`.
- Nested lists (e.g., token holdings) use divided rows with hover states changing the row background to `#F8FAFC`.
- Balance figures within cards align right with strict tabular figures; asset icons sit left within 40px circular wrappers.

### Chips & Protocol Badges
- Background `#F1F5F9`, border `1px solid #E2E8F0`, typography `label-sm` in `#334155`.
- Network Status Badges (e.g., Ethereum, Base, Solana) feature a 6px status dot alongside the network name. Active states utilize a tertiary mint dot (`#10B981`) with a subtle pulse.

### Form Inputs & Keypad Controls
- Inputs feature background `#F8FAFC`, border `1px solid #E2E8F0`, typography `body-lg` in `#0F172A`, corner radius `0.5rem`.
- Focus state: Surface turns `#FFFFFF`, border shifts to `#2775CA`, paired with a `0 0 0 3px rgba(39, 117, 202, 0.15)` focus ring.
- Specialized Crypto Amount Input: Ghost border with massive centered or left-aligned `display` font size, accompanied by a dynamic max-balance button pill in `#F1F5F9`.

### Checkboxes & Segmented Controls
- Segmented chain/duration switchers (1D, 1W, 1M, 1Y, ALL) utilize a `#F1F5F9` track with a floating `#FFFFFF` active indicator pill elevated by Level 1 shadow.
- Checkboxes use a 16px square with `0.25rem` corners. Unchecked: border `#CBD5E1`. Checked: background `#2775CA` with a white checkmark.

### Additional Wallet-Specific Components
- **Address & Hash Pill**: Truncated monospaced presentation (`0x1a...4f9b`) wrapped in a `#F8FAFC` container with one-click copy feedback animation.
- **Gas Fee Indicator**: Compact inline module pairing a stylized fuel glyph with low/standard/fast radio pills and estimated execution latency.
- **Transaction Receipt Drawer**: Bottom-anchored sheet featuring animated confirmation checkmarks, granular block confirmations, step-by-step route breakdowns, and external block explorer links.