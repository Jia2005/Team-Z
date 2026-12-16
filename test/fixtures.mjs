import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegister } from '../src/register.mjs';
import { rate } from '../src/pricing.mjs';
import { loadRateTable } from '../src/rate-table.mjs';
import { NOTICE_VERSION } from '../src/consent.mjs';

/**
 * Shared fixtures: the seeded demo shop, the seeded claim, and the cover the demo
 * presents. Every number a test asserts is derived from these, so a change to the
 * demo data shows up as a failing test rather than a stale doc.
 */

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));

export const rateTable = loadRateTable(path.join(ROOT, 'data', 'rate-table.json'));
export const demoWalkthrough = readJson('data/demo/walkthrough.json');
export const demoClaim = readJson('data/demo/claim.json');

export const demoRegister = () => buildRegister(demoWalkthrough.shop, demoWalkthrough.items);

/** A consent body that the server will accept: the notice version must match what it serves. */
export const CONSENT_BODY = Object.freeze({ accepted: true, name: 'Sunita Pawar', language: 'en', noticeVersion: NOTICE_VERSION });

/** The cover the demo presents: 100% sum insured, burglary on, ₹2,500 excess, ₹5 lakh liability. */
export const DEMO_OPTIONS = Object.freeze({
  sumInsuredPct: 100,
  addons: ['stock_burglary'],
  excessPaise: 250000,
  liabilityLimitLakh: 5,
});

export const demoQuote = (overrides = {}) =>
  rate({ register: demoRegister(), options: { ...DEMO_OPTIONS, ...overrides }, rateTable });

/**
 * A vision double for tests that do not care about the model: it returns the same
 * seeded evidence the mock provider does, without the simulated latency.
 */
export const demoVision = {
  extractAssets: async ({ language = 'en' } = {}) => ({
    provider: 'mock',
    model: null,
    live: false,
    photos: demoWalkthrough.photos,
    shop: { ...demoWalkthrough.shop, language },
    items: demoWalkthrough.items,
    warnings: [],
  }),
  extractDamage: async () => ({
    provider: 'mock',
    model: null,
    live: false,
    photos: demoClaim.photos,
    event: demoClaim.event,
    lines: demoClaim.lines,
    warnings: [],
  }),
};

/** Walk a fresh session to the point just after the claim has been reconciled. */
export async function sessionAtReconciliation(journey, options = {}) {
  const session = journey.newSession({ language: 'en' });
  journey.recordConsent(session, { ...CONSENT_BODY });
  await journey.captureWalkthrough(session, { images: [] }, { vision: demoVision });
  journey.affirmLines(session, { ids: session.register.items.map(item => item.id), mode: 'bulk' });
  journey.confirmRegister(session);
  journey.priceCover(session, { ...DEMO_OPTIONS, ...options }, { rateTable });
  await journey.captureClaim(session, { images: [] }, { vision: demoVision });
  journey.reconcileClaim(session, { rateTable });
  return session;
}
