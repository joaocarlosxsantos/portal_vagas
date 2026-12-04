# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People looking for software development jobs. The initial content and filters focus on developers, including stack, seniority, contract, work mode, and salary range. The exact geographic audience is not documented.

## Product Purpose

RadarDev brings development jobs from multiple sources into a searchable portal. People can filter opportunities, open the source listing, save jobs, and track application progress. Success means finding relevant jobs quickly and keeping the next step for each one visible.

## Positioning

The product combines developer-focused filters with a personal record of saved jobs and application-link clicks. Applications continue on the source site; RadarDev does not submit applications on the user's behalf.

## Operating Context

The public landing page includes an interactive sample search. Registered users search the live job list and manage saved jobs and application progress. Job descriptions belong to their source sites, and outbound links should make the destination clear. The interface supports desktop and mobile use.

## Capabilities and Constraints

- Public landing, login, registration, job search with filters and details, and a personal applications list.
- Preserve authentication and the Content Security Policy nonce.
- Preserve light and dark themes, keyboard access, visible focus, readable contrast, and touch targets of at least 44 px.
- Keep existing APIs, data, and business rules unchanged.
- Do not add dependencies, external fonts, downloaded assets, or paid assets for this redesign.
- Search examples are demonstration data and must remain identified as such.

## Brand Commitments

The product name is RadarDev. Existing interface copy is in Brazilian Portuguese.

## Evidence on Hand

The repository contains sample jobs in `src/fixtures/demo-jobs.ts`, live job search and action flows, authentication routes, and source attribution in the landing page. Do not invent employers, salaries, outcomes, or source coverage.

## Product Principles

- Make relevance easy to judge before opening a listing.
- Keep the source and destination of each listing clear.
- Keep saved and applied-to jobs visible as work in progress.
- Describe only actions the product performs.

## Accessibility & Inclusion

Keep all flows usable by keyboard, expose visible focus, preserve labels and inline form errors, maintain WCAG AA text contrast, and use touch targets of at least 44 px.
