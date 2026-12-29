---
name: design-profile
description: Design a new component or page module for ki.norge.no, or propose a change to its visual profile, so it fits what is live and follows Designsystemet. Use when a task adds or changes how something looks, such as a card, a box, a page layout, a color, a font size or an icon.
---

# Design for ki.norge.no

"Frontend UI" in `AGENTS.md` has the rules for code. This skill says how to get from an idea to a component that fits
the site, and how to propose a change to the profile itself.

## Where the truth is

1. **What is live on ki.norge.no.** `main` can be ahead of it, so check the page and not only the code.
2. **The code:** `designsystemet.config.json` and `design-tokens/` for color and size,
   `apps/frontend/src/styles/global.css`
   for the fonts, and `apps/frontend/src/components/` for the components.
3. **The Figma library,** [Visuell profil og komponenter](https://www.figma.com/design/F7Y8JRu9eht2oEr4VheBV4). It shows
   what is live, with a page per component. You may not have access to Figma. The code is then enough. Do not guess
   what Figma shows.

## The profile in short

- **Idea:** safe and responsible, but moving at full speed. Warm and human, never cold or bureaucratic.
- **Fonts:** PT Serif for headings, Instrument Sans for everything else.
- **Color:** `accent` leads. `brand1`, `brand2` and `brand3` set sections and modules apart. Pick a role such as
  `--ds-color-surface-tinted`, and set `data-color` on the element. Never write a hex value.
- **Shape:** flat, filled surfaces and calm space. Look at the nearest existing component for radius and padding.
- **Icons:** Aksel, through `AkselIcon.astro`. Use an icon when it helps someone understand, not as decoration. It is
  hidden from screen readers, so the text beside it must carry the meaning.
- **Illustrations:** hand-drawn and deliberately imperfect. Use the ones that exist. Do not generate new ones.
- **Text:** plain Norwegian, without jargon.

## A new component

1. **State the need** in one sentence: who needs it, on which page, and what they cannot do today.
2. **Look for one that exists,** in this order: a component in `apps/frontend/src/components/`, a variant of one, a
   component or
   pattern in Designsystemet. Stop at the first that meets the need, and say what you checked.
3. **Ask before you invent.** When none fits, describe two options to the person who asked, with what each costs, and
   let them choose.
4. **Build it** from Designsystemet's parts and variables, at 390 px and at desktop width. Draw all the states it has:
   hover, focus, empty, long text, and with and without an image.
5. **Check it:**
   - works with the keyboard, with visible focus
   - headings come in order, and text and controls meet WCAG contrast
   - text at 200 percent zoom does not overlap or disappear
   - sits well beside the components it will stand next to
6. **Does an editor fill it in?** Then it needs a schema change. Stop and read the schema rules in `AGENTS.md` before
   you write any of it. A field added only in the composer works locally and never reaches production.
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
5. After the decision, change the source, run `pnpm run tokens:build`, and record it in `docs/reports/decision-log.md`.

## Not decided

Do not settle these on your own. Follow what is live, and raise them when they matter to the task.

- The value words: the profile and design.digdir.no use different ones.
- The grid: the profile has 12 columns, and articles use a side column and a text column.
- `brand3`: peach on the site, orange in the profile.
- Colors with no variable, such as the white of the event card and the yellow and green guidance boxes.
