---
name: RadarDev
description: Developer jobs made easier to scan and compare.
colors:
  primary-light: "#0a0a0a"
  primary-hover-light: "#27272a"
  accent-text-light: "#3f6212"
  accent-lime: "#a3e635"
  primary-dark: "#a3e635"
  primary-hover-dark: "#bef264"
  canvas-light: "#fafafa"
  surface-light: "#ffffff"
  subtle-light: "#f4f4f5"
  ink-light: "#0a0a0a"
  text-light: "#52525b"
  border-light: "#e4e4e7"
  canvas-dark: "#0a0a0a"
  surface-dark: "#141414"
  subtle-dark: "#1c1c1e"
  ink-dark: "#fafafa"
  text-dark: "#a1a1aa"
  border-dark: "#27272a"
  success-bg-light: "#ccfbf1"
  success-text-light: "#115e59"
  success-bg-dark: "#134e4a"
  success-text-dark: "#5eead4"
typography:
  display:
    fontFamily: 'var(--font-jakarta), system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "clamp(1.8rem, 2.7vw, 2.5rem)"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.04em"
  body:
    fontFamily: 'var(--font-jakarta), system-ui, -apple-system, "Segoe UI", sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: 'var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, Menlo, monospace'
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
spacing:
  control: "9px 16px"
  section: "28px"
components:
  button-primary-light:
    backgroundColor: "{colors.primary-light}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "9px 16px"
    height: "44px"
  button-primary-dark:
    backgroundColor: "{colors.primary-dark}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.md}"
    padding: "9px 16px"
    height: "44px"
---

# Design System: RadarDev

## Overview

**Creative North Star: "Preto e Lima — High-Contrast Developer Job Register"**

RadarDev presents opportunities as a crisp, high-contrast register inspired by Vercel's neutral precision paired with electric lime (`#A3E635`) accents. The palette is owner-approved ("Preto e lima") with strict WCAG AA contrast across light and dark themes, preserving Portuguese/English copy, clear source attribution, synthetic-data labels, keyboard access, and visible focus.

**Key Characteristics:**
- High-contrast neutral black/white surfaces with `#A3E635` lime emphasis.
- Direct sans-serif typography (`Plus Jakarta Sans`) and monospace (`JetBrains Mono`) for counts, tags, and compensation.
- Clean surfaces separated with thin borders and consistent spacing.

## Colors

Because `#A3E635` does not meet WCAG AA contrast on white backgrounds as text or links, light and dark themes split primary action and accent-text roles deliberately:

### Primary & Accent
- **Primary Action (Light):** `#0a0a0a` background with `#ffffff` text (`19.80:1`), hover `#27272a` (`14.89:1`).
- **Primary Action (Dark):** `#a3e635` background with `#0a0a0a` text (`13.13:1`), hover `#bef264` (`15.15:1`).
- **Accent Text & Links (Light):** `#3f6212` (lime-800) on `#ffffff` (`7.08:1`) and `#fafafa` (`6.78:1`).
- **Accent Text & Links (Dark):** `#a3e635` on `#0a0a0a` (`13.13:1`) and `#141414` (`12.22:1`).
- **Accent Tint / Chips:** `#ecfccb` with `#365314` text in light (`8.05:1`); `#1a2e05` with `#bef264` text in dark (`11.19:1`).
- **Brand Dot:** `#a3e635` on `#0a0a0a` in light; `#0a0a0a` on `#a3e635` in dark.

### Status & Semantic (Distinguishable from Lime Accent)
- **Status / Success:** `#115e59` on `#ccfbf1` in light (`6.73:1`); `#5eead4` on `#134e4a` in dark (`6.41:1`).
- **Warning:** `#6b4408` on `#fef6e0` in light (`7.93:1`); `#fcd34d` on `#2d2310` in dark (`10.71:1`).
- **Danger:** `#b42318` on `#ffffff` (`6.57:1`) / `#fef2f2` (`6.01:1`) in light; `#f87171` on `#141414` (`6.66:1`) / `#331919` (`5.87:1`) in dark.

### Neutral
- **Canvas:** `#fafafa` light, `#0a0a0a` dark.
- **Surface:** `#ffffff` light, `#141414` dark.
- **Subtle Surface:** `#f4f4f5` light, `#1c1c1e` dark.
- **Elevated Surface:** `#ffffff` light, `#222225` dark.
- **Ink (Primary Text):** `#0a0a0a` light, `#fafafa` dark.
- **Muted Text (Secondary):** `#52525b` light, `#a1a1aa` dark.
- **Subtle Border:** `#e4e4e7` light, `#27272a` dark.
- **Control Border:** `#71717a` light and dark.

### Named Rules
**The Source-Visible Rule.** Keep the source or synthetic status visible next to each opportunity; never imply the portal submits applications.

## Typography

**Display & Body Font:** `Plus Jakarta Sans`, with system sans-serif fallbacks.<br>
**Label/Mono Font:** `JetBrains Mono`, with `ui-monospace`, `SFMono-Regular`, `Menlo`, `monospace` fallbacks.

**Character:** Compact, crisp sans-serif headings keep the page functional. Monospace is reserved for technical tags, counts, dates, and salary details.

### Hierarchy
- **Display** (700, `clamp(1.8rem, 2.7vw, 2.5rem)`, 1.08): Landing headline.
- **Headline** (700, 1.75rem–2.5rem, ~1.08): Page and section headings.
- **Title** (600–700, 0.9375rem–1.5rem, 1.25): Panel and opportunity titles.
- **Body** (400, 1rem, 1.45–1.6): Descriptions and supporting content; constrain long text to readable measures.
- **Label** (600, 0.8125rem–0.875rem): Filters, technical tags, and compact metadata.

## Layout

Preserve the existing layout: centered container (`1280px` max, `1360px` at >=1600px) with responsive gutters, side-by-side landing hero and interactive demo at wide widths, one-column opportunity rows, and mobile stacking at `767px` and below. Preserve touch controls at `44px` minimum height.

## Elevation & Depth

Surfaces rely primarily on tonal contrast and `1px` borders, with subtle elevation shadows (`--shadow-sm`, `--shadow-md`) reserved for hover states, modals, and floating toasts.

## Shapes

Use `6px` (`--radius-sm`) for compact badges/inputs, `8px` (`--radius-md`) for buttons and chips, and `12px`–`16px` (`--radius-lg`/`--radius-xl`) for cards and dialogs.

## Components

### Buttons
- **Shape:** `8px` corners; minimum height `44px`.
- **Primary:** Black (`#0a0a0a`) with white text in light theme; lime (`#a3e635`) with black text in dark theme.
- **Accent:** Surface fill with `--accent-text` border and text (`#3f6212` light / `#a3e635` dark).
- **Secondary:** Surface background, `--text-primary`, and `--border-control`.
- **Hover / Focus / Disabled:** Darken/lighten primary on hover; `3px` `--focus-ring` outline with `2px` offset (`#3f6212` light / `#a3e635` dark); `0.58` opacity when disabled.

### Chips & Badges
- **Filter Chips:** `8px` corners, `44px` min-height; active state uses `--primary` / `--text-on-primary`.
- **Status Pills:** Distinct teal semantic tokens (`--success-bg` / `--success-text`) so application status never blends with lime accents.

## Do's and Don'ts

### Do:
- **Do** preserve WCAG AA contrast in both light and dark themes and visible keyboard focus.
- **Do** use `#3f6212` (or darker) for lime text/links on light backgrounds, never `#a3e635` directly on white.
- **Do** label sample listings as demonstration data and keep the external application destination clear.
- **Do** keep touch targets at least `44px` high.

### Don't:
- **Don't** place `#a3e635` text, links, or thin borders directly on white/light surfaces.
- **Don't** invent source coverage, salaries, employers, or application outcomes.
- **Don't** reintroduce emerald (`#0d6e4f` / `#34d399`) or provisional navy/gold tokens.
