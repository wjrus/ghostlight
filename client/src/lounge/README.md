These helpers adapt The Lounge at [70db8bc](https://github.com/thelounge/thelounge/tree/70db8bcb6faf98e9c2a09018e26c28ae3eaa0b09) under the [MIT license](../../public/the-lounge-license.txt), included with the site.

- `parseStyle.ts` uses the fragment parser, control codes, and style merging from `client/js/helpers/ircmessageparser/parseStyle.ts`. This version uses strict types, keeps one active color per layer, handles reverse video, and folds adjacent fragments in a single pass.
- `helpers.ts` uses `client/js/helpers/colorClass.ts` for stable nickname colors and `client/js/helpers/inputHistory.ts` for history, adapted to the EPIC API.
- `colors.css` includes the IRC color table and formatting from `client/css/style.css`.
