'use strict';
// Pricing engine for 3D signs. Pure functions: no DB, no I/O, fully unit-testable.
// ALL numbers in DEFAULT_CONFIG are rough SEK estimates (not real prices) so the system works out of the box.
// Replace them with your real material prices, labour rate and margin (Calculator > Settings, admin only).
const { z } = require('zod');

const TYPES = ['led_letters', 'flat_letters', 'lightbox'];

const DEFAULT_CONFIG = {
  currency: 'SEK',
  vatPercent: 25,
  marginPercent: 40,          // sell price = cost x (1 + margin)
  minimumOrderCents: 150000,   // never sell below this (excl. VAT)
  wasteFactor: 1.15,          // material offcuts
  customersSeeEstimate: true, // false = customers only submit; staff see the price
  instantQuotes: true,        // true = a quote made from the calculator is priced at once, so the customer can accept without waiting
  geometry: { widthFactor: 0.65, fillFactor: 0.55, perimeterFactor: 4.5 }, // average-letter approximations
  materials: {
    acrylic_3: { label: 'Acrylic 3 mm', costPerM2Cents: 70000, color: '#f4f4f4', thicknessMm: 3, densityKgM3: 1180 },
    acrylic_5: { label: 'Acrylic 5 mm', costPerM2Cents: 100000, color: '#f4f4f4', thicknessMm: 5, densityKgM3: 1180 },
    acrylic_10: { label: 'Acrylic 10 mm', costPerM2Cents: 180000, color: '#f4f4f4', thicknessMm: 10, densityKgM3: 1180 },
    pvc_10: { label: 'PVC foam 10 mm', costPerM2Cents: 50000, color: '#ffffff', thicknessMm: 10, densityKgM3: 600 },
    aluminium_2: { label: 'Aluminium 2 mm', costPerM2Cents: 120000, color: '#b8bec6', thicknessMm: 2, densityKgM3: 2700 },
    stainless_15: { label: 'Stainless steel 1.5 mm', costPerM2Cents: 260000, color: '#9aa0a8', thicknessMm: 1.5, densityKgM3: 7900 },
  },
  lightColors: {
    warm_white: { label: 'Warm white 3000K', color: '#ffd9a0', extraPerModuleCents: 0 },
    cool_white: { label: 'Cool white 6500K', color: '#e8f1ff', extraPerModuleCents: 0 },
    red: { label: 'Red', color: '#ff3030', extraPerModuleCents: 200 },
    blue: { label: 'Blue', color: '#3a6bff', extraPerModuleCents: 200 },
    rgb: { label: 'RGB colour changing', color: '#d070ff', extraPerModuleCents: 1000 },
  },
  mountingOptions: {
    none: { label: 'No mounting hardware', perLetterCents: 0, perLightboxCents: 0 },
    pins: { label: 'Pins on a template (wall)', perLetterCents: 4500, perLightboxCents: 27000 },
    spacers: { label: 'Spacers (stand-off)', perLetterCents: 10000, perLightboxCents: 65000 },
    raceway: { label: 'Raceway / mounting rail', perLetterCents: 15000, perLightboxCents: 100000 },
    beam: { label: 'On a beam', perLetterCents: 12000, perLightboxCents: 75000 },
    ladder_frame: { label: 'Ladder frame', perLetterCents: 19000, perLightboxCents: 120000 },
    letter_frame: { label: 'Letter frame', perLetterCents: 24000, perLightboxCents: 150000 },
  },
  backCostPerM2Cents: 50000,
  paintCostPerM2Cents: 40000,
  led: {
    spacingCm: 8, moduleCostCents: 1200, wattsPerModule: 0.72,
    psuCostPerWattCents: 2500, psuReserve: 1.2,
    lightboxStripCostPerM2Cents: 50000, lightboxWattsPerM2: 40,
  },
  labor: {
    ratePerHourCents: 60000, letterBaseHours: 0.4, letterHoursPer10cm: 0.12,
    lightboxBaseHours: 2, lightboxHoursPerM2: 3,
  },
  installation: { perLetterCents: 20000, lightboxCents: 150000 },
  lightbox: { frameCostPerMeterCents: 20000, printCostPerM2Cents: 70000 },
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
  instantQuotes: z.boolean().default(true),
  geometry: z.object({ widthFactor: pos.max(3), fillFactor: pos.max(1), perimeterFactor: pos.max(20) }),
  materials: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.object({ label: z.string().min(1).max(60), costPerM2Cents: money, color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#f4f4f4'), thicknessMm: pos.max(100).default(3), densityKgM3: pos.max(20000).default(1200) }))
    .refine((o) => Object.keys(o).length > 0, 'At least one material is required'),
  lightColors: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.object({
    label: z.string().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), extraPerModuleCents: money,
  })).default(DEFAULT_CONFIG.lightColors),
  mountingOptions: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.object({
    label: z.string().min(1).max(60), perLetterCents: money, perLightboxCents: money,
  })).default(DEFAULT_CONFIG.mountingOptions),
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
  lightColor: z.string().max(40).optional(),
  mounting: z.string().max(40).optional(),
  text: z.string().max(200).optional(),      // kept with the quote; used by the 3D preview and spec sheet
  font: z.string().max(40).optional(),
  profileId: z.number().int().positive().optional(),
  // Measured from an uploaded SVG in the browser (replaces the average-letter geometry). Staff verify before the real quote.
  shape: z.object({
    areaCm2: z.number().positive().max(10_000_000), perimeterCm: z.number().positive().max(10_000_000),
    widthCm: z.number().positive().max(2000), heightCm: z.number().positive().max(2000), pieces: z.number().int().min(1).max(500),
  }).refine((s) => s.areaCm2 <= s.widthCm * s.heightCm * 1.001 && s.perimeterCm >= s.widthCm + s.heightCm, 'Shape measurements are inconsistent').optional(),
  faceRal: z.string().regex(/^[0-9]{4}$/).optional(),
  housingRal: z.string().regex(/^[0-9]{4}$/).optional(),
  beamRal: z.string().regex(/^([0-9]{4}|letter)$/).optional(),
  beamMm: z.number().int().min(10).max(120).optional(),
  cable: z.enum(['standard', 'custom']).optional(),
  uploadedDesign: z.boolean().optional(),
});

// Per-customer price terms, set by an admin. Every field is optional: unset means "use the shop default".
const customerPricingSchema = z.object({
  discountPercent: z.number().min(-100).max(90).optional(),
  marginPercent: z.number().min(0).max(1000).optional(),
  minimumOrderCents: money.optional(),
  vatPercent: z.number().min(0).max(100).optional(),
  showPrice: z.boolean().optional(),
  instantQuotes: z.boolean().optional(),
  note: z.string().max(500).optional(),
}).strict();

function applyCustomer(config, cp) {
  if (!cp) return config;
  const c = { ...config };
  for (const k of ['marginPercent', 'minimumOrderCents', 'vatPercent']) if (cp[k] !== undefined) c[k] = cp[k];
  if (cp.discountPercent !== undefined) c.discountPercent = cp.discountPercent;
  if (cp.showPrice !== undefined) c.customersSeeEstimate = cp.showPrice;
  if (cp.instantQuotes !== undefined) c.instantQuotes = cp.instantQuotes;
  return c;
}

class PricingError extends Error {}

function estimate(rawInput, config, extras = {}) {
  const inp = inputSchema.parse(rawInput);
  const c = config;
  const face = c.materials[inp.faceMaterial];
  const side = c.materials[inp.sideMaterial];
  if (!face) throw new PricingError(`Unknown face material: ${inp.faceMaterial}`);
  if (!side) throw new PricingError(`Unknown side material: ${inp.sideMaterial}`);

  const lightColour = inp.lightColor ? (c.lightColors || {})[inp.lightColor] : null;
  if (inp.lightColor && !lightColour) throw new PricingError(`Unknown light colour: ${inp.lightColor}`);
  const mount = inp.mounting ? (c.mountingOptions || {})[inp.mounting] : null;
  if (inp.mounting && !mount) throw new PricingError(`Unknown mounting option: ${inp.mounting}`);
  const colourExtra = lightColour ? lightColour.extraPerModuleCents : 0;

  const lines = []; // each: {key, cents} for ONE sign; multiplied by quantity later
  const add = (key, cents) => lines.push({ key, cents: Math.round(cents) });
  const depthM = inp.depthCm / 100;
  const waste = c.wasteFactor;
  let ledWatts = 0;
  let approx = null;
  let weightKg = 0;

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
    add('led', area * (c.led.lightboxStripCostPerM2Cents + colourExtra * 100)); // colour surcharge counted as ~100 modules per m2
    ledWatts = area * c.led.lightboxWattsPerM2;
    add('labor', (c.labor.lightboxBaseHours + c.labor.lightboxHoursPerM2 * area) * c.labor.ratePerHourCents);
    if (mount && mount.perLightboxCents) add('mounting', mount.perLightboxCents);
    if (inp.installation) add('installation', c.installation.lightboxCents);
    approx = { widthCm: inp.widthCm, heightCm: inp.lightboxHeightCm };
    weightKg = area * (face.thicknessMm / 1000) * face.densityKgM3 + perim * depthM * (side.thicknessMm / 1000) * side.densityKgM3;
  } else {
    if (inp.shape && !inp.heightCm) inp.heightCm = inp.shape.heightCm; // an uploaded design carries its own height
    if ((!inp.shape && !inp.letters) || !inp.heightCm) throw new PricingError('Letter count and height are required');
    const g = c.geometry;
    const hM = inp.heightCm / 100;
    const n = inp.shape ? inp.shape.pieces : inp.letters;
    const faceArea = inp.shape ? inp.shape.areaCm2 / 10000 / n : hM * (hM * g.widthFactor) * g.fillFactor; // m2 per letter
    const perim = inp.shape ? inp.shape.perimeterCm / 100 / n : hM * g.perimeterFactor;                    // m per letter
    weightKg = n * (faceArea * (face.thicknessMm / 1000) * face.densityKgM3 + perim * depthM * (side.thicknessMm / 1000) * side.densityKgM3);
    add('face', n * faceArea * face.costPerM2Cents * waste);
    add('sides', n * perim * depthM * side.costPerM2Cents * waste);
    add('back', n * faceArea * c.backCostPerM2Cents * waste);
    if (inp.painted) add('paint', n * (faceArea + perim * depthM) * c.paintCostPerM2Cents);
    if (inp.type === 'led_letters') {
      const modules = n * Math.ceil((perim * 100) / c.led.spacingCm);
      add('led', modules * (c.led.moduleCostCents + colourExtra));
      ledWatts = modules * c.led.wattsPerModule;
    }
    add('labor', n * (c.labor.letterBaseHours + c.labor.letterHoursPer10cm * (inp.heightCm / 10)) * c.labor.ratePerHourCents);
    if (mount && mount.perLetterCents) add('mounting', n * mount.perLetterCents);
    if (inp.installation) add('installation', n * c.installation.perLetterCents);
    approx = inp.shape ? { widthCm: Math.round(inp.shape.widthCm), heightCm: Math.round(inp.shape.heightCm) }
      : { widthCm: Math.round(n * inp.heightCm * g.widthFactor * 1.1), heightCm: inp.heightCm }; // rough: depends on the font
  }
  if (ledWatts > 0) add('power_supply', ledWatts * c.led.psuReserve * c.led.psuCostPerWattCents);

  const qty = inp.quantity;
  const breakdown = lines.map((l) => ({ key: l.key, cents: l.cents * qty }));
  const costCents = breakdown.reduce((s, l) => s + l.cents, 0);
  const adjust = (1 + (extras.profileAdjustPercent || 0) / 100) * (1 - (c.discountPercent || 0) / 100);
  let sellCents = Math.round(costCents * (1 + c.marginPercent / 100) * adjust);
  const minimumApplied = sellCents < c.minimumOrderCents;
  if (minimumApplied) sellCents = c.minimumOrderCents;
  const vatCents = Math.round(sellCents * c.vatPercent / 100);
  return {
    currency: c.currency, costCents, marginPercent: c.marginPercent, sellCents, vatCents,
    totalInclVatCents: sellCents + vatCents, minimumApplied, breakdown, approx, discountPercent: c.discountPercent || 0,
    weightKg: Math.round(weightKg * qty * 100) / 100,
  };
}

// What a customer may see: no cost, margin or breakdown.
const publicView = (e) => ({
  currency: e.currency, sellCents: e.sellCents, vatCents: e.vatCents, totalInclVatCents: e.totalInclVatCents,
  approx: e.approx, discountPercent: e.discountPercent, weightKg: e.weightKg,
});

module.exports = { TYPES, DEFAULT_CONFIG, configSchema, inputSchema, customerPricingSchema, applyCustomer, estimate, publicView, PricingError };

