# Consolidate collectors v17–v21 into one tested release

Branch: `pruebas` (dev/integration). `main` = production, untouched until tested.
Test runner: `node tests/all.cjs` (29 files). Golden: `node tests/run.cjs --update`.

## Specs

- **S1** — Consolidate v17, v18, v19, v20 and v21 into a single version keeping the most current options. For resource collection the best one was v17.
- **S2** — Delete the leftover versions or keep them as historical; bump the version number if needed.
- **S3** — Make the necessary commits and push without touching `main`. Work stays on the secondary branch until tested, then moves to `main`. Propose/implement the branch layout (dev, production, main, …).
- **S4** — Review with care; optimize, recycle, keep it minimal.
- **S5** — Minimal HUD: the minimum, with the other options customizable.
- **S6** — Minimal main popup.
- **S7** — Custom execution time: default 2 hours per module (meat and resources), adaptable (e.g. 4 hours really runs 4 hours) with the established 3–7 minute pauses to avoid detection.
- **S8** — Show the remaining time as `min:ss`.
- **S9** — Show how many icons were detected during calibration.
- **S10** — On reload/autostart, move the map to the ideal collection coordinates.

## Findings (evidence)

- Real meat bubble from `sr-meat-2026-11-20T00-12-09-766Z.png`: white card **46x48**, **364–375 red px**, **211–258 dark (<70) px** in the 3 px expanded box.
- `resources.js` detector is the same in fix17/19/20/21 (profiles: `56..88`, `82..122`, `30..54@ar0.88–1.15`); fix21 only adds `__srActive`/`__srCriticalUntil`/resume hooks.
- `meat.js` and `wood.js` are identical across fix17–21.
- fix21 adds: `social.js`, `social-detect.js`, `social-templates.js`, HUD pause gate, Social popup card, manifest registration.
- The 11 failing tests come from unrealistic fixtures (no dark outline, 24–44 px cards, res using red icons that v17 now ignores as meat).

## Tasks

- T1 — Consolidate source: fix21 as base (hud, popup, background, manifest, social*, resources with the v17 detector). Bump to 2.16.0. [done 3c08aa9]
- T2 — Modernize synthetic fixtures to match the real frame (dark outline, real sizes, res = stone/wood/gold) and regenerate golden. [done 3c08aa9]
- T3 — Minimal HUD. [pending]
- T4 — Minimal popup + remaining time `min:ss` + calibration count. [pending]
- T5 — Custom duration default 2 h with 3–7 min pauses, adaptable per module. [pending]
- T6 — Autostart: move camera to ideal collection coordinates. [pending]
- T7 — Branch layout + docs. [done 0ce3efe]
- T8 — Work-unit commits + push to `pruebas`; `main` untouched. [done: 7e838ad..4da0ef0]
- T9 — Darts helper (read-only): compute the weekly board from `dartsRandomSeed` and show the 6 balloons to pick (one per slot) in the popup. [done 9bb3a56, week fix ec6692b]
- T10 — Autostart queue `res -> meat -> social`. [done a6a4eaa]
- T11 — Calibration to the measured card: resources default profile 36–58 (real 45x47), extra 59–86 and 82–114 profiles; meat red threshold and min box scale with the blob (46→300 unchanged, 30→~140). [done 5b55798]
- T12 — Auto-frame on start: one capture, spiral of human-speed drags (right/up first) until `frameTarget` bubbles, then center. Dialog/stop/no-drag abort it. [done 71d90b8]
- T13 — Wood click bursts: up to 3 trees per cycle (nearest first, never two clicks on the same sprite), queue cap 9, and the "villager is not cutting" window grows one cut time per queued tree. [done bf6df73]
- T14 — Wood queue 15 by default, adjustable from the popup (1–50, persisted as `woodMaxQueue`). [done]
- T15 — Remaining time as `min:ss` in the HUD rows and the popup; the last calibration count stays on the calibrate button. [done]
- T16 — Minimal popup: one compact card per module (dot, name, `min:ss`, toggle, stats, calibrate), with the meat timings and collect mode behind "More options". [done b05ae3e]
- T17 — Session budget: 2 h by default, breaks inside the budget, adjustable in hours (meat and resources). The deadline is absolute, so 4 h really runs 4 h; meat derives its rounds from it and trims the last one, resources keeps starting blocks while a useful one fits. [done]

## Log

- **L1**: "quiero que tomes las v17,18,19,20,21 y dejes las opciones mas actuales toma en cuenta que la mejor para recoleccion de recursos era la 17 una vez eso consolidad en solo uno solo y elimina lo demas o metelo como historico y actualiza el numero de la version si es necesaio realiza los commit y push necesarios sin tocar main deberia estar en rama secundaria hasta que sea probado para pasar a main o como recomiendas la distribucion de las ramas realizalo como lo considers prudente la orgazacion como por ejemplo entornos: dev,produccion,main, etc revisa con pienzas los realizalo desde optimizaciones reciclar y minimalista el HUD es decir lo minimo y las demas opciones que se puedan personalizar como por ejemplo el tiempo de ejecucion personalizado por default 2 horas pero que se puedan adaptar cda opcion a lo que se ponga personalizado es decir si por defaul son 2 horas que funcione cada una dos horas recoleccion de carne y recursos si cambio a 4 horas se adapate con los tiempos de pausas ya establecidos es decir 4 horas con pausas de 3-7 mintus para evitar deteccion pero tambien que se pueda adaptar y minimalista el popup principal y que tambien muestreel tiempo faltante por ejemplo min:ss y ahi mismo cuanto iconos detecto en la calibracion y la recarga que se mueva a las cordenadas de a recoleccion ideonea"
- **L2**: Heredado de la sesión previa: el Árbol sintético falla 11/25 tests; el frame real de meat mide 46x48 con ~370 px rojos y ~240 px oscuros. Los fixtures son el problema, no el detector.
