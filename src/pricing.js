'use strict';
// Pricing engine for 3D signs. Pure functions: no DB, no I/O, fully unit-testable.
// ALL numbers in DEFAULT_CONFIG are PLACEHOLDERS so the system works out of the box.
// Replace them with your real material prices, labour rate and margin (Calculator > Settings, admin only).
const { z } = require('zod');

const TYPES = ['led_letters', 'flat_letters', 'lightbox'];

const DEFAULT_CONFIG = {
  currency: 'EUR',
  vatPercent: 21,
  marginPercent: 40,          // sell price = cost x (1 + margin)
  minimumOrderCents: 15000,   // never sell below this (excl. VAT)
  wasteFactor: 1.15,          // material offcuts
  customersSeeEstimate: true, // false = customers only submit; staff see the price
  geometry: { widthFactor: 0.65, fillFactor: 0.55, perimeterFactor: 4.5 }, // average-letter approximations
  materials: {
    acrylic_3: { label: 'Acrylic 3 mm', costPerM2Cents: 6500 },
    acrylic_5: { label: 'Acrylic 5 mm', costPerM2Cents: 9500 },
    acrylic_10: { label: 'Acrylic 10 mm', costPerM2Cents: 17000 },
    pvc_10: { label: 'PVC foam 10 mm', costPerM2Cents: 4500 },
    aluminium_2: { label: 'Aluminium 2 mm', costPerM2Cents: 11000 },
    stainless_15: { label: 'Stainless steel 1.5 mm', costPerM2Cents: 24000 },
  },
  backCostPerM2Cents: 4500,
  paintCostPerM2Cents: 3500,
  led: {
    spacingCm: 8, moduleCostCents: 120, wattsPerModule: 0.72,
    psuCostPerWattCents: 250, psuReserve: 1.2,
    lightboxStripCostPerM2Cents: 4500, lightboxWattsPerM2: 40,
  },
  labor: {
    ratePerHourCents: 5500, letterBaseHours: 0.4, letterHoursPer10cm: 0.12,
    lightboxBaseHours: 2, lightboxHoursPerM2: 3,
  },
  installation: { perLetterCents: 1500, lightboxCents: 12000 },
  lightbox: { frameCostPerMeterCents: 1800, printCostPerM2Cents: 6500 },
};

const money = z.number().int().min(0).max(100_000_000);
const nonneg = z.number().min(0).max(100000);
const pos = z.number().positive().max(100000);
const configSchema = z.object({
  currency: z.string().length(3),
  vatPercent: z.number().min(0).max(100),
  marginPercent: z.number().min(0).max(1000),
  minimumOrderCents: money,
  wasteFactor: z.number().min(1).max(3),
  customersSeeEstimate: z.boolean(),
  geometry: z.object({ widthFactor: pos.max(3), fillFactor: pos.max(1), perimeterFactor: pos.max(20) }),
  materials: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.object({ label: z.string().min(1).max(60), costPerM2Cents: money }))
    .refine((o) => Object.keys(o).length > 0, 'At least one material is required'),
  backCostPerM2Cents: money,
  paintCostPerM2Cents: money,
  led: z.object({
    spacingCm: pos, moduleCostCents: money, wattsPerModule: pos, psuCostPerWattCents: money,
    psuReserve: z.number().min(1).max(3), lightboxStripCostPerM2Cents: money, lightboxWattsPerM2: pos,
  }),
  labor: z.object({
    ratePerHourCents: money, letterBaseHours: nonneg, letterHoursPer10cm: nonneg,
    lightboxBaseHours: nonneg, lightboxHoursPerM2: nonneg,
  }),
  installation: z.object({ perLetterCents: money, lightboxCents: money }),
  lightbox: z.object({ frameCostPerMeterCents: money, printCostPerM2Cents: money }),
});

const inputSchema = z.object({
  type: z.enum(TYPES),
  quantity: z.number().int().min(1).max(1000).default(1),   // identical signs
  letters: z.number().int().min(1).max(500).optional(),      // letter types
  heightCm: z.number().min(2).max(500).optional(),            // letter height
  widthCm: z.number().min(10).max(1000).optional(),           // lightbox
  lightboxHeightCm: z.number().min(10).max(1000).optional(),  // lightbox
  depthCm: z.number().min(0.5).max(60).default(5),
  faceMaterial: z.string().min(1).max(40),
  sideMaterial: z.string().min(1).max(40),
  painted: z.boolean().default(false),
  installation: z.boolean().default(false),
});

class PricingError extends Error {}

function estimate(rawInput, config) {
  const inp = inputSchema.parse(rawInput);
  const c = config;
  const face = c.materials[inp.faceMaterial];
  const side = c.materials[inp.sideMaterial];
  if (!face) throw new PricingError(`Unknown face material: ${inp.faceMaterial}`);
  if (!side) throw new PricingError(`Unknown side material: ${inp.sideMaterial}`);

  const lines = []; // each: {key, cents} for ONE sign; multiplied by quantity later
  const add = (key, cents) => lines.push({ key, cents: Math.round(cents) });
  const depthM = inp.depthCm / 100;
  const waste = c.wasteFactor;
  let ledWatts = 0;

  if (inp.type === 'lightbox') {
    if (!inp.widthCm || !inp.lightboxHeightCm) throw new PricingError('Width and height are required for a lightbox');
    const w = inp.widthCm / 100, h = inp.lightboxHeightCm / 100;
    const area = w * h, perim = 2 * (w + h);
    add('face', area * face.costPerM2Cents * waste);
    add('print', area * c.lightbox.printCostPerM2Cents * waste);
    add('frame', perim * c.lightbox.frameCostPerMeterCents);
    add('sides', perim * depthM * side.costPerM2Cents * waste);
    add('back', area * c.backCostPerM2Cents * waste);
    if (inp.painted) add('paint', (perim * depthM) * c.paintCostPerM2Cents);
    add('led', area * c.led.lightboxStripCostPerM2Cents);
    ledWatts = area * c.led.lightboxWattsPerM2;
    add('labor', (c.labor.lightboxBaseHours + c.labor.lightboxHoursPerM2 * area) * c.labor.ratePerHourCents);
    if (inp.installation) add('installation', c.installation.lightboxCents);
  } else {
    if (!inp.letters || !inp.heightCm) throw new PricingError('Letter count and height are required');
    const g = c.geometry;
    const hM = inp.heightCm / 100;
    const faceArea = hM * (hM * g.widthFactor) * g.fillFactor; // m2 per letter
    const perim = hM * g.perimeterFactor;                       // m per letter
    const n = inp.letters;
    add('face', n * faceArea * face.costPerM2Cents * waste);
    add('sides', n * perim * depthM * side.costPerM2Cents * waste);
    add('back', n * faceArea * c.backCostPerM2Cents * waste);
    if (inp.painted) add('paint', n * (faceArea + perim * depthM) * c.paintCostPerM2Cents);
    if (inp.type === 'led_letters') {
      const modules = n * Math.ceil((perim * 100) / c.led.spacingCm);
      add('led', modules * c.led.moduleCostCents);
      ledWatts = modules * c.led.wattsPerModule;
    }
    add('labor', n * (c.labor.letterBaseHours + c.labor.letterHoursPer10cm * (inp.heightCm / 10)) * c.labor.ratePerHourCents);
    if (inp.installation) add('installation', n * c.installation.perLetterCents);
  }
  if (ledWatts > 0) add('power_supply', ledWatts * c.led.psuReserve * c.led.psuCostPerWattCents);

  const qty = inp.quantity;
  const breakdown = lines.map((l) => ({ key: l.key, cents: l.cents * qty }));
  const costCents = breakdown.reduce((s, l) => s + l.cents, 0);
  let sellCents = Math.round(costCents * (1 + c.marginPercent / 100));
  const minimumApplied = sellCents < c.minimumOrderCents;
  if (minimumApplied) sellCents = c.minimumOrderCents;
  const vatCents = Math.round(sellCents * c.vatPercent / 100);
  return {
    currency: c.currency, costCents, marginPercent: c.marginPercent, sellCents, vatCents,
    totalInclVatCents: sellCents + vatCents, minimumApplied, breakdown,
  };
}

// What a customer may see: no cost, margin or breakdown.
const publicView = (e) => ({
  currency: e.currency, sellCents: e.sellCents, vatCents: e.vatCents, totalInclVatCents: e.totalInclVatCents,
});

module.exports = { TYPES, DEFAULT_CONFIG, configSchema, inputSchema, estimate, publicView, PricingError };
