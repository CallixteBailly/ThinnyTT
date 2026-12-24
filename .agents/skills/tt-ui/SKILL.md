---
name: tt-ui
description: Change the ThinnyTT React console, themes or English and French translations.
---

Locate the view in `packages/ui/src/components/`. Follow the data to its hook or `api.ts`. Check both languages in the translation file used by adjacent views, such as `i18n.ts` or `settingsStrings.ts`.

Read only the relevant screen section in `DESIGN.md`. Reuse theme variables. Use `--mark-*` for state text and strokes and `--signal-*` for fills. Check light and dark themes, keyboard navigation and narrow layouts.

Test pure views with `renderToStaticMarkup` and `LangProvider`. Exercise changed interactions in the UI. Run `bun run agent check ui` and attach a screenshot to the PR for visible changes.
