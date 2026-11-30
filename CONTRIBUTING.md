# Contributing to MapNG

Fixes, features, test cases and bug reports are all welcome. This page is short on purpose.

## Plain JavaScript, on purpose

MapNG is plain JavaScript (ES modules) and Vue 3. There is no TypeScript, no linter setup and no code generation
step to learn: if you can read JavaScript, you can read and change any file here. That is a choice, made to keep the
bar low for BeamNG modders and first-time contributors. Please don't convert files to TypeScript or add a compile
step in a pull request.

## Set up

```bash
git clone https://github.com/nikkiluzader/mapng.git
cd mapng
npm install
npm run dev          # the website, at http://localhost:5173
```

Node.js 22 or newer. The desktop app is in `desktop/` (Electron); see the README for how to run it.

## Tests

```bash
npm install
(cd desktop && npm install)   # some tests load the desktop app's export runner
npm test                      # about two minutes
```

The tests use Node's built-in test runner (`node --test`), with no test framework. They also run on GitHub for every
pull request. A change to how a level is built comes with a test: most cases are small synthetic scenes in `tests/`.

## Where things are

- `services/`: everything that builds a level, one module per subject (bridges, sidewalks, racetracks, railways...).
- `services/exportBeamNGLevel.js`: the export's order of stages, a short list. Each stage is a function in a
  `services/beamngStage*.js` module, and what the stages call is in `services/beamng*.js` modules by subject (roads,
  junction paint, bridges and tunnels, vegetation, street furniture, the report...). New work goes into its own
  module and is called from a stage, not added to this file.
- `components/`, `stores/`, `composables/`: the Vue interface.
- `locales/`: the interface texts, in 7 languages.
- `desktop/`: the desktop app. `worker/`: the website's Cloudflare Worker.
- `docs/known-issues.md`: problems seen before in the game and their causes. Worth a look before a long hunt.

## Rules that matter

- **No code for one place.** A fix for a street in one city is a general rule plus a test scene that reproduces it.
- **Open data only**, worldwide where possible. A level must still build well from OpenStreetMap and terrain alone.
- **Never guess a BeamNG file format.** Check BeamNG's documentation and how the official levels do it.
- **Real-world alignment comes first.** Terrain and map data line up exactly; nothing trades that for speed.
- **Every interface text in all 7 languages** (en, de, es, fr, it, pl, ru). A machine translation is fine to start
  with: say so in the pull request.
- **A new package** comes with the updated `package-lock.json`. Otherwise leave the lock files alone.

## Pull requests

- Branch from `dev` and open the pull request against `dev`. `main` is what mapng.com runs.
- One subject per pull request. Say what it changes in a level and how you checked it (a test, a screenshot from the
  game, a before and after).
- For anything large, open an issue or ask on [Discord](https://discord.gg/j6ZvcF8rgk) first, so nobody builds
  something twice.

## Bug reports

Open a [GitHub issue](https://github.com/nikkiluzader/mapng/issues) with the MapNG version, the BeamNG.drive version,
the place and settings, and the level's `export_report.txt` (it is inside every level ZIP). A screenshot helps.

By contributing you agree that your work is released under the project's [MIT license](LICENSE).
