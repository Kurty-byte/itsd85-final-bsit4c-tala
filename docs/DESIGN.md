---
name: Aether Desktop
colors:
  surface: '#f8f9ff'
  surface-dim: '#cbdbf5'
  surface-bright: '#f8f9ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eff4ff'
  surface-container: '#e5eeff'
  surface-container-high: '#dce9ff'
  surface-container-highest: '#d3e4fe'
  on-surface: '#0b1c30'
  on-surface-variant: '#43474e'
  inverse-surface: '#213145'
  inverse-on-surface: '#eaf1ff'
  outline: '#74777f'
  outline-variant: '#c4c6cf'
  surface-tint: '#485f82'
  primary: '#00152f'
  on-primary: '#ffffff'
  primary-container: '#0f2a4a'
  on-primary-container: '#7a92b7'
  inverse-primary: '#b0c8f0'
  secondary: '#0051d5'
  on-secondary: '#ffffff'
  secondary-container: '#316bf3'
  on-secondary-container: '#fefcff'
  tertiary: '#001916'
  on-tertiary: '#ffffff'
  tertiary-container: '#00302b'
  on-tertiary-container: '#29a195'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#d4e3ff'
  primary-fixed-dim: '#b0c8f0'
  on-primary-fixed: '#001c3a'
  on-primary-fixed-variant: '#304869'
  secondary-fixed: '#dbe1ff'
  secondary-fixed-dim: '#b4c5ff'
  on-secondary-fixed: '#00174b'
  on-secondary-fixed-variant: '#003ea8'
  tertiary-fixed: '#89f5e7'
  tertiary-fixed-dim: '#6bd8cb'
  on-tertiary-fixed: '#00201d'
  on-tertiary-fixed-variant: '#005049'
  background: '#f8f9ff'
  on-background: '#0b1c30'
  surface-variant: '#d3e4fe'
typography:
  display-lg:
    fontFamily: Space Grotesk
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 44px
    letterSpacing: -0.025em
  headline-lg:
    fontFamily: Space Grotesk
    fontSize: 28px
    fontWeight: '600'
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Space Grotesk
    fontSize: 22px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.015em
  headline-sm:
    fontFamily: Space Grotesk
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.01em
  title-md:
    fontFamily: IBM Plex Sans
    fontSize: 15px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: -0.005em
  title-sm:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: 0em
  body-lg:
    fontFamily: IBM Plex Sans
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 22px
    letterSpacing: 0em
  body-md:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
    letterSpacing: 0em
  body-sm:
    fontFamily: IBM Plex Sans
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
    letterSpacing: 0.005em
  label-md:
    fontFamily: IBM Plex Sans
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: IBM Plex Sans
    fontSize: 11px
    fontWeight: '500'
    lineHeight: 14px
    letterSpacing: 0.02em
  code-inline:
    fontFamily: IBM Plex Mono
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
    letterSpacing: 0em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  margin: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 0.75rem
  space-lg: 1rem
  space-xl: 1.5rem
---

## Brand & Style

The design system is engineered for data-dense, mission-critical desktop productivity and specialized professional software. It couples high-precision utility with an authoritative corporate anchor, prioritizing sustained mental focus, visual clarity, and rapid task execution.

### Brand Character & Core Pillars
- **Authoritative & Composed:** Built around a commanding deep Navy Blue anchor that conveys structural stability, trust, and executive-grade precision.
- **Architectural Clarity:** Layouts maintain crisp, legible visual separation with hairpins and disciplined container boundaries, banishing decorative clutter in favor of data density.
- **Intentional Contrast:** Chromatic accents are withheld until user action or key state shifts require direct attention, preserving an unencumbered workspace.

### Design Archetype
The visual language operates under **Technical Corporate Minimalism**. It synthesizes tailored high-density layouts, subtle cool-slate tonal layering, disciplined hairline dividers, and surgical interactive highlights into a focused, ergonomic desktop interface.

## Colors

The recalibrated palette establishes deep corporate Navy Blue (`#0F2A4A`) as the primary anchor, introducing commanding executive presence across major surfaces, navigation headers, and primary controls. An energetic cobalt blue (`#2563EB`) acts as the secondary accent for active interactive states, links, and operational callouts, preventing deep navy from dulling dynamic feedback.

### Key Roles & Container Relationships
- **Primary Navy (`#0F2A4A`):** The foundational anchor color. Governs high-priority triggers, core navigation frames, key active tab markers, and dominant UI containers.
- **Primary Container (`#1E3A5F`):** A mid-depth navy tone providing softened emphasis for filled toolbar groupings and dark-accented sidebars, paired with `#E0ECFB` text for compliant readability.
- **Secondary Action Blue (`#2563EB`):** Dedicated interactive accent that commands immediate visual notice for focus outlines, selection indicators, progress bars, and high-frequency toggles.
- **Tertiary Teal (`#0D9488`):** Reserved for secondary status confirmations, analytical highlights, verified tags, and telemetry badges.
- **Neutral & Structural (`#64748B`):** Cool slate tint driving low-contrast outlines (`#CBD5E1`), subtle dividers (`#E2E8F0`), and secondary typographic metadata.

### Background & Surface Hierarchy
- **Canvas Base:** `#F8FAFC` provides a resting backdrop that prevents glare during extended desktop sessions.
- **Window/Card Surface:** `#FFFFFF` separates actionable panels from ambient canvas space.
- **Surface Containers (`#F1F5F9` to `#D3DEEC`):** Layered blue-tinted cool grays establish nested visual hierarchy across side drawers, search bars, and tabular headers without heavy drop shadows.

## Typography

Typography pairs the engineered geometric presence of **Space Grotesk** across macro display and headline tiers with the compact, technical precision of **IBM Plex Sans** and **IBM Plex Mono** for body copy, tabular grids, form controls, and hardware telemetry snippets.

### Typographic Distribution
- **Headlines & Display (Space Grotesk):** Provides crisp, technical geometry for section headers, KPI counters, viewports, and modal titles. Negative letter-spacing tightens display scale for compact desktop layouts.
- **Controls & Data (IBM Plex Sans & IBM Plex Mono):** Handles data tables, property sheets, RFID hex UIDs, and timers with neutral geometry, generous x-height, and tabular numeric characters to prevent layout jitter during live data updates.
- **Muted Hierarchy:** Primary text uses deep navy black (`#0B192C`) to anchor contrast, while secondary descriptions and field labels shift to muted slate (`#334155` and `#64748B`).

## Layout & Spacing

Layout geometry follows a desktop-optimized, multi-pane architecture organized on a strict 4px sub-grid, supporting high density without visual overcrowding.

### Pane & Grid Architecture
- **Multi-Pane Workspaces:** Interfaces are divided into a collapsible persistent left rail (220px to 260px), a fluid central canvas/workspace, and a dockable utility inspector (280px to 340px).
- **Hairline Pane Dividers:** Panes are delineated by 1px rules (`#E2E8F0`) instead of thick margins or deep drop shadows.
- **Rhythm & Gaps:** Interior padding within panels relies on `space-sm` (8px) and `space-md` (12px) for item grouping, scaling up to `space-lg` (16px) for card interiors and `space-xl` (24px) for section breaks.

## Elevation & Depth

Visual hierarchy uses **Tonal Layering and Hairline Boundaries**, reinforced by low-opacity, cold-tinted ambient shadows for floating layers. This prevents visual clutter in complex multi-window workflows.

### Elevation Hierarchy
1. **Level 0 (Base Canvas - `#F8FAFC`):** Primary viewport backdrop behind dockable panels and data grids. Completely flat.
2. **Level 1 (Docked Surfaces - `#FFFFFF`):** Workcards, toolbars, and inspector sheets. Outlined with a 1px border (`#E2E8F0`), with no drop shadow.
3. **Level 2 (Interactive & Hovered Tiles):** Activated grid rows, draggable cards, or hovered toolbars. Surrounded by a 1px border (`#CBD5E1`) and a subtle cold shadow: `0 2px 4px rgba(11, 25, 44, 0.05), 0 1px 2px rgba(11, 25, 44, 0.03)`.
4. **Level 3 (Popovers & Context Menus):** Action menus, dropdown pickers, and tooltips. Framed by a 1px outline (`#CBD5E1`) with elevated projection: `0 8px 16px -2px rgba(11, 25, 44, 0.10), 0 4px 6px -2px rgba(11, 25, 44, 0.04)`.
5. **Level 4 (Modals & Command Palettes):** Centered application overlays. Supported by an ambient backdrop scrim (`rgba(11, 25, 44, 0.35)` with a 3px backdrop blur) and deep elevation: `0 20px 25px -5px rgba(11, 25, 44, 0.16), 0 8px 10px -6px rgba(11, 25, 44, 0.08)`.

## Shapes

The design system maintains **Rounded (`2`)** geometry, standardizing on a baseline radius across controls and data elements. This ensures a balanced, polished look suitable for modern desktop software.

### Shape Scale
- **Interactive Controls (8px / `0.5rem`):** Buttons, inputs, search bars, tree rows, and context menu items.
- **Panels & Dialogs (12px / `rounded-lg`):** Flyouts, dropdown containers, cards, and docked panels.
- **Application Modals (16px / `rounded-xl`):** Heavy dialog windows and centered command sheets.
- **Pills (9999px):** Notification counts, status chips, and avatar masks.

## Components

### Buttons & Action Triggers
- **Primary:** Filled with Primary Navy (`#0F2A4A`) with `#FFFFFF` text. Hover transitions to `#1E3A5F` with a swift 120ms ease; active press transitions scale to `0.985` for tactile click feedback.
- **Accent/Action:** Filled with Secondary Blue (`#2563EB`) with `#FFFFFF` text, applied selectively to high-intent conversions or positive actions.
- **Secondary:** Surface `#FFFFFF` with 1px border (`#CBD5E1`) and `#334155` text. Hover shifts background to `#F1F5F9` and border to `#64748B`.
- **Ghost/Tertiary:** Transparent fill, `#334155` text. Hover applies `#F1F5F9` fill and sharpens text to `#0B192C`.

### Form Controls & Inputs
- **Text Inputs:** Height 32px. Filled with `#FFFFFF`, bounded by 1px outline (`#CBD5E1`). Focus activates a 1px border (`#0F2A4A`) and a 2px outer ambient halo in `#2563EB` at 25% opacity.
- **Checkboxes & Radios:** 14px size. Unchecked state uses `#FFFFFF` fill with 1px outline (`#64748B`). Checked state fills `#0F2A4A` displaying a crisp white geometric mark.

### Chips & Badges
- **Status Badges:** Height 20px, font `label-sm`. Built with soft tint fills matched to deep text:
  - Neutral: `#F1F5F9` fill, `#334155` text.
  - Informational/Active: `#DBEAFE` fill, `#1E40AF` text.
  - Verified/Success: `#CCFBF1` fill, `#115E59` text.
  - Alert: `#FEE2E2` fill, `#991B1B` text.
- **Filter Chips:** Height 24px, 4px corner radius. Inactive chips use `#FFFFFF` fill with `#CBD5E1` outline. Active chips fill `#0F2A4A` with `#FFFFFF` text.

### Tree Views & Navigation
- **Navigation Rails:** Primary active links use a subtle tint `#E8EEF5` with `#0F2A4A` text and a solid 3px vertical navy accent along the left edge.
- **Tree Rows:** 28px item height, indented 12px per nest level. Hover renders full-row background tint in `#F1F5F9`.

### Data Cards & Split Panes
- **Cards:** Surface-container-lowest (`#FFFFFF`) with a 1px hairline border (`#E2E8F0`). Subheaders employ `#F8FAFC` container fill with `label-sm` uppercase text in `#64748B`.
- **Splitters:** 3px transparent hover hit zone along pane borders that lights up in `#2563EB` during dragging.