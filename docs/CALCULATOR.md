# 3D sign calculator

Menu: **3D sign calculator** (everyone), **Pricing settings** (admin only). Engine: `src/pricing.js` (pure functions, unit-tested in `tests/pricing.test.js`).

> **Every price in the defaults is a placeholder.** Before quoting real customers, open *Pricing settings* and enter your real material costs, labour rate, LED/PSU costs and margin. Then calibrate the geometry factors against 3 to 5 signs you have already built (see below).

## Products

| Type | Inputs | Cost lines |
|---|---|---|
| `led_letters` (illuminated) | letters, height, depth, face and side material, painted, installation, quantity | face, sides, back, paint, LED modules, power supply, labour, installation |
| `flat_letters` (raised, non-lit) | same | same without LED and power supply |
| `lightbox` | width, height, depth, materials, painted, installation, quantity | face, print, frame, sides, back, paint, LED strip, power supply, labour, installation |

## Formulas (per sign, then multiplied by quantity)

Letters, with `h` = height in m, `n` = letters:

- face area per letter = `h x (h x widthFactor) x fillFactor`
- outline length per letter = `h x perimeterFactor`
- face = `n x faceArea x faceMaterial.costPerM2 x wasteFactor`
- sides = `n x outline x depth x sideMaterial.costPerM2 x wasteFactor`
- back = `n x faceArea x backCostPerM2 x wasteFactor`
- LED modules = `n x ceil(outline_cm / spacingCm)` x module cost; power supply = `modules x watts x psuReserve x cost per W`
- labour = `n x (letterBaseHours + letterHoursPer10cm x height/10) x hourly rate`

Lightbox, with `A` = width x height (m), `P` = perimeter (m): face and print from `A`, frame from `P`, sides from `P x depth`, LED strip and power supply from `A`, labour = `base + perM2 x A` hours.

Selling price = `cost x (1 + margin%)`, never below `minimumOrderCents`; VAT added on top.

## Calibrating

`widthFactor`, `fillFactor` and `perimeterFactor` approximate an *average* letter. Bold or narrow fonts differ by 20 to 30%. Build the estimate for signs you know the real material cost of, compare, and adjust the three factors until the error is small. If you need exact per-letter prices, the next step is to import the letter outlines (DXF/SVG) and measure the true area and perimeter; this is planned in `docs/PLAN.md` (phase 3).

## Who sees what

- Staff and admins: full breakdown, internal cost and margin; the suggested price is pre-filled when pricing a quote.
- Customers: selling price and VAT only (no cost, margin or breakdown). Set `customersSeeEstimate` to `false` to hide prices from customers entirely; they can still submit a request and your team prices it.
- A customer's *Request a quote with these specs* button creates a quote that stores the inputs. The server recomputes the estimate itself, so a customer cannot send a fake price.

## API

`GET /api/calculator/options`, `POST /api/calculator/estimate`, `GET|PUT /api/calculator/config` (admin). `POST /api/quotes` accepts an optional `calc` object. Details: `docs/openapi.yaml`.

## Step-by-step wizard and 3D preview

The calculator page is a six-step wizard (Design, Size, Material, Light, Mounting, Quote) with a live summary,
a 3D preview, automatic draft saving (browser `localStorage`, per user, re-validated against the server's options on load),
a printable spec sheet and a "Request a quote" button that creates a quote with the calculation attached.

- **3D preview**: `client-src/preview3d.js` (three.js + opentype.js) is bundled by `npm run build:client` into `public/vendor/preview3d.js`.
  The bundle and fonts are committed, so deployment needs no build step. Rebuild only after editing `client-src/`.
  It loads lazily, so other pages are unaffected, and it works under the strict CSP (no inline scripts, no CDN).
- **Fonts** in `public/vendor/fonts/` come from `@fontsource` (Roboto, Roboto Slab, Pacifico). Licence texts and a NOTICE file sit next to them.
  If you add a font, check its licence first.
- **Geometry is indicative only**: letters are extruded from the chosen font by height and depth; lightboxes are boxes.
  The overall size shown is an approximation. Exact outlines from DXF/SVG are a later phase.
- **New pricing settings**: `lightColors` (with per-module surcharge) and `mountingOptions` (per letter / per lightbox), editable under Pricing settings.
  All values are placeholders until you enter real prices.
