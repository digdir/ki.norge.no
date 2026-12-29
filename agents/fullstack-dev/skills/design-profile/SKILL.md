---
name: design-profile
description: Design a new component or page module for ki.norge.no, or propose a change to its visual profile, so it fits what is live and follows Designsystemet. Use when a task adds or changes how something looks, such as a card, a box, a page layout, a color, a font size or an icon.
---

# Design for ki.norge.no

"Frontend UI" in `AGENTS.md` has the rules for code. This skill says how to get from an idea to a component that fits
the site, and how to propose a change to the profile itself.

## Where the truth is

1. **What is live on ki.norge.no.** `main` can be ahead of it, so check the page and not only the code.
2. **The code:** `designsystemet.config.json` for color and radius, `apps/frontend/src/styles/global.css` for the fonts,
   and `apps/frontend/src/components/` for the components. `design-tokens/` and `design-tokens-build/` are generated
   from the config, so never edit them by hand.
3. **The Figma library,** [Visuell profil og komponenter](https://www.figma.com/design/F7Y8JRu9eht2oEr4VheBV4). It shows
   what is live, with a page per component. You can work without it, since the page and the code show what
   is live. Do not guess what Figma shows when you cannot open it.

## The profile in short

- **Idea:** safe and responsible, but moving at full speed. Warm and human, never cold or bureaucratic.
- **Fonts:** PT Serif, `--ki-heading-font`, for headings, and Instrument Sans, `--ds-font-family`, for the rest. Some
  components differ: titles in the event card and the guidance boxes are in Instrument Sans, and quotes and dates can
  be in PT Serif. Follow the components yours will stand beside.
- **Color:** `accent` leads. `brand1` and `brand2` set sections and modules apart. `brand3` and `brand4` are in the
  theme but not used on the site, so using one is a change to the profile. Pick a role such as
  `--ds-color-surface-tinted`, and set `data-color` on the element. White is `--ds-color-surface-default` with
  `data-color="neutral"`. Never write a hex value, also where an older component does.
- **Shape:** flat, filled surfaces and calm space. Look at the nearest existing component for radius and padding.
- **Icons:** Aksel, through `AkselIcon.astro` in Astro components and `@navikt/aksel-icons` in React islands. Use an
  icon when it helps someone understand, not as decoration. Hide it from screen readers, and let the text beside it
  carry the meaning.
- **Illustrations:** hand-drawn and deliberately imperfect. Use the ones that exist. Do not generate new ones.
- **Text:** plain Norwegian, without jargon.

## A new component

1. **State the need** in one sentence: who needs it, on which page, and what they cannot do today.
2. **Look for one that exists,** in this order: a component in `apps/frontend/src/components/`, a variant of one, a
   component or pattern in Designsystemet. Stop at the first that meets the need, and say what you checked.
   When none does, a designer may have drawn one that is not built yet. Look in the Figma files linked in
   `docs/development.md`, or ask the person if you cannot open them.
3. **Ask before you invent.** When there is no drawing either, describe two options to the person who asked, with what
   each costs, and let them choose.
4. **Does an editor fill it in?** Then it needs a schema change. Stop and ask the person who gave you the task before
   you plan one. `AGENTS.md` has the schema rules: a field added only in the composer works locally and never reaches
   production.
5. **Build it** from Designsystemet's parts and variables, at 390 px and at desktop width. Draw all the states it has:
   hover, focus, empty, long text, and with and without an image.
6. **Check it:**
   - works with the keyboard, with visible focus
   - headings come in order, and text and controls meet WCAG contrast
   - text at 200 percent zoom does not overlap or disappear
   - sits well beside the components it will stand next to
7. **Show it** with screenshots at both widths, as the `pr-evidence` skill describes.
8. **Say that Figma must be updated** once the change is live: a component page with variants, an example, use and
   source, and the Umbraco card.

## A change to the profile

A change to a color, a font, a size or a rule reaches every page, so it is a proposal and never a side effect of
another task.

1. Write down the problem and where it shows, with links to pages.
2. Show today's version and one to three alternatives on the same real pages, on desktop and mobile.
3. Say what each alternative changes: the components, the contrast, and the Figma variables.
4. A designer decides. Do not change `designsystemet.config.json` or `global.css` for good before that.
5. After the decision, change the source, and record it in `docs/reports/decision-log.md`. Fonts are changed in
   `global.css`, with `fonts.css` beside it and the files in `apps/frontend/public/fonts/`, and need no token build.
   Change the preloads in `Layout.astro` and the names in `apps/stats-kinorgeportal/public/app.css` with them.
6. Color and radius are changed in `designsystemet.config.json`, and then need `pnpm run tokens:build`. That command
   stops on a question about migrating the config, and brings changes to the tokens that nobody asked for, as
   `docs/dependencies.md` says. Do not answer the question or pass `--yes`. Stop and tell the person: the
   migration has to go in first, as its own pull request.

## Not decided

Do not settle these on your own. Follow what is live, and raise them when they matter to the task.

- The value words: the profile and design.digdir.no use different ones.
- The grid: the profile has 12 columns, and articles use a side column and a text column.
- `brand3`: peach in the theme, orange in the profile, and not used on the site.
- The yellow and green of the guidance boxes, which have no variable.
