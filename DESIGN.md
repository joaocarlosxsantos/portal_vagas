---
name: RadarDev
description: Developer jobs made easier to scan and compare.
colors:
  navy: "#12243d"
  blue: "#1f4b87"
  blue-hover: "#183b6c"
  gold: "#f2c744"
  canvas-light: "#f4f6f9"
  surface-light: "#ffffff"
  subtle-light: "#e8edf3"
  ink-light: "#17263d"
  text-light: "#4d5e75"
  border-light: "#d1dae6"
  canvas-dark: "#101a2a"
  surface-dark: "#192638"
  subtle-dark: "#24344a"
  ink-dark: "#f3f6fa"
  text-dark: "#c2cede"
  border-dark: "#354961"
typography:
  display:
    fontFamily: 'Arial, "Helvetica Neue", sans-serif'
    fontSize: "clamp(1.8rem, 2.7vw, 2.5rem)"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.04em"
  body:
    fontFamily: 'Arial, "Helvetica Neue", sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: 'ui-monospace, "Cascadia Code", Consolas, monospace'
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  sm: "4px"
  md: "6px"
spacing:
  control: "8px 14px"
  section: "28px"
components:
  button-primary:
    backgroundColor: "{colors.blue}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
    height: "44px"
  button-accent:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.sm}"
    padding: "8px 14px"
    height: "44px"
---

# Design System: RadarDev

## Overview

**Creative North Star: "The Developer Job Register" (provisional)**

RadarDev presents opportunities as a practical register: direct headings, compact source details, and rows that make roles easy to compare. The navy and gold direction and catalog-in-rows layout are provisional per coordinator guidance; owner approval is still pending. This system preserves the product's Portuguese copy, clear source attribution, synthetic-data labels, light and dark themes, keyboard access, and visible focus.

**Key Characteristics:**
- A restrained navy, blue, and gold palette.
- Direct sans-serif typography and data-forward content.
- Flat surfaces separated with thin borders and spacing.

## Colors

The palette uses navy as interface chrome, blue for light-theme primary actions, and gold for action emphasis in both themes.

### Primary
- **Register Navy** (#12243d): Header and strong interface chrome.
- **Working Blue** (#1f4b87): Light-theme primary actions and links.
- **Signal Gold** (#f2c744): Accent actions, selected emphasis, and dark-theme primary actions.

### Neutral
- **Cool Canvas** (#f4f6f9 light, #101a2a dark): Page background.
- **Paper Surface** (#ffffff light, #192638 dark): Demo and listing surfaces.
- **Quiet Surface** (#e8edf3 light, #24344a dark): Controls and secondary surfaces.
- **Ink** (#17263d light, #f3f6fa dark): Primary text.
- **Muted Text** (#4d5e75 light, #c2cede dark): Supporting text.
- **Fine Rule** (#d1dae6 light, #354961 dark): Dividers and row boundaries.

### Named Rules
**The Source-Visible Rule.** Keep the source or synthetic status visible next to each opportunity; never imply the portal submits applications.

## Typography

**Display Font:** Arial, with Helvetica Neue and sans-serif fallbacks<br>
**Body Font:** Arial, with Helvetica Neue and sans-serif fallbacks<br>
**Label/Mono Font:** ui-monospace, Cascadia Code, Consolas, monospace

**Character:** Compact, familiar sans-serif headings keep the page functional. Monospace is reserved for technical tags and salary details where it is used in the current UI.

### Hierarchy
- **Display** (700, clamp(1.8rem, 2.7vw, 2.5rem), 1.08): Landing headline.
- **Headline** (700, 1.75rem–2.5rem, about 1.08): Page and section headings.
- **Title** (600–700, 0.9375rem–1.5rem, 1.25): Panel and opportunity titles.
- **Body** (400, 1rem, 1.45–1.6): Descriptions and supporting content; constrain long text to readable measures.
- **Label** (600, 0.8125rem–0.875rem): Filters, technical tags, and compact metadata.

## Layout

Use a centered container with flexible gutters. The landing hero places its headline and summary side by side at wider widths; the interactive demo follows as a full-width surface. Opportunity results are one-column rows with title, source, metadata, compensation, and actions. The landing steps use three columns at wide widths and stack on narrow screens. At 767px and below, hero content and steps stack; preserve touch controls at 44px minimum height.

## Elevation & Depth

The interface is flat at rest. Depth comes from background tone changes and thin borders; there are no decorative shadows in the landing and auth redesign.

## Shapes

Use mostly square geometry. General controls use 4px corners and shared panels use 6px where present; listing rows and auth cards stay square with thin dividing rules.

## Components

### Buttons
- **Shape:** 4px corners; minimum height 44px.
- **Primary:** Blue with white text in light theme; gold with navy text in dark theme.
- **Accent:** Gold with navy text for opportunity actions.
- **Secondary:** Surface background, readable text, and a control border.
- **Hover / Focus:** Darken the action color on hover; use a visible 3px focus outline with 2px offset on auth controls.

### Chips
- **Style:** Compact, square-cornered controls with a thin border; avoid pill styling.
- **State:** Distinguish selected filters with palette and border changes.

### Cards / Containers
- **Corner Style:** 6px panels or square listing/auth surfaces.
- **Background:** Surface for opportunity rows; subtle tone for filter controls.
- **Shadow Strategy:** None; use thin borders and tonal contrast.
- **Border:** 1px subtle rule between rows and around the demo panel.
- **Internal Padding:** 12–16px on controls and panel headers; 16px on demo results.

### Inputs / Fields
- **Style:** Surface fill, control border, 4px corner, and 44px minimum height.
- **Focus:** Visible high-contrast outline; keep keyboard focus distinct from hover.

### Navigation
- **Style:** Navy chrome with light text, compact outlined controls, and gold or blue action emphasis; allow links to wrap on mobile.

### Opportunity Rows
Keep job title, source/status, location and work mode, compensation, tags, and actions easy to scan in that order. Mark demonstration records explicitly and keep apply actions semantically separate from save actions.

## Do's and Don'ts

### Do:
- **Do** preserve light and dark theme contrast and visible keyboard focus.
- **Do** label sample listings as demonstration data and keep the external application destination clear.
- **Do** keep touch targets at least 44px high.
- **Do** use thin rules, spacing, and surface tones to group content.

### Don't:
- **Don't** invent source coverage, salaries, employers, or application outcomes.
- **Don't** style every control as a rounded pill or every listing as a floating card.
- **Don't** use decorative title kickers, side stripes, or shadows in this system.
- **Don't** describe the provisional palette and layout as owner-approved until confirmed.
