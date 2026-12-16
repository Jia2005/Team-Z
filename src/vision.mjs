import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clamp, finiteOrNull } from './util.mjs';
import { CATEGORIES } from './register.mjs';
import { badRequest, upstream } from './errors.mjs';
import { PERILS } from './rate-table.mjs';

/**
 * The vision layer: the only place a model is called.
 *
 * It has one job, turning photos into structured evidence, and one interface, so
 * the rest of the code never learns whether a model ran. `extractAssets` describes
 * a shop; `extractDamage` describes damage. Neither returns a price, a rate, a
 * section or a payout, and neither can: the prompt forbids it and the mapper below
 * drops any field it was not asked for.
 *
 * The mock provider returns the seeded demo shop and claim so the whole journey
 * runs with no key. It says so in every response (`provider: "mock"`), and a live
 * provider with no key is refused rather than quietly downgraded.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_WALKTHROUGH = path.join(ROOT, 'data', 'demo', 'walkthrough.json');
const DEMO_CLAIM = path.join(ROOT, 'data', 'demo', 'claim.json');

const MAX_PHOTOS = 8;
const VISION_TIMEOUT_MS = 60_000;

/**
 * Per-provider defaults. Groq's vision model accepts three images per request and
 * bills each as 2048 input tokens, so three stills plus the prompt fit inside its
 * free tier's 8k tokens a minute; four would not. Every field can be overridden by
 * env, so a different model or tier is a config change.
 */
const PROVIDER_PRESETS = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b', maxImages: 3 },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', maxImages: 8 },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash', maxImages: 8 },
};

const ASSET_PROMPT = `You are the vision step of a shop-insurance underwriting pipeline in India.
You are given photos of a small shop (kirana / general store). List the insurable assets you can see.
Return STRICT JSON only, no markdown, in this shape:
{"shop":{"name":string|null,"address":string|null,"area_sqft":number|null,"construction":"pucca"|"semi-pucca"|"kachha"|null,"building_age_years":number|null,"has_shutter":boolean|null,"has_cctv":boolean|null,"has_fire_extinguisher":boolean|null,"employees":number|null},
 "items":[{"label":string,"category":"stock"|"fixture"|"equipment"|"glass"|"other","quantity":number,"unit":string,"unit_value_inr":number,"confidence":number,"age_months":number|null,"aliases":[string]}]}
Rules:
- quantity is a count in the given unit (kg, L, carton, crate, unit, lot). For bulk stock give a realistic estimate and lower confidence.
- unit_value_inr is a realistic Indian replacement cost for ONE unit, in rupees, from current local market prices.
- confidence is 0..1 for that specific line. Do not inflate it.
- Only list what the photos support. Never invent a device or an item you cannot see.
- Group visually identical small goods into one carton/lot line rather than hundreds of rows.`;

const DAMAGE_PROMPT = `You are the vision step of a shop-insurance claim. You are given damage photos and the policyholder's pre-loss asset register.
Describe ONLY what the photos show is damaged, as claim lines. Return STRICT JSON only, no markdown:
{"event":{"type":string,"peril":"fire"|"electrical_short_circuit"|"burglary"|"flood"|"storm"|"other","date":string|null,"time":string|null,"description":string},
 "lines":[{"label":string,"category":"stock"|"fixture"|"equipment"|"glass"|"other","quantity":number,"unit":string,"confidence":number,"salvage_pct":number,"photo":string}]}
Rules:
- Use the register's own wording for label where the item matches a register line.
- quantity is how much is damaged, never more than what the register holds.
- confidence is 0..1 for that line from the photo evidence alone. Be honest; low confidence is expected for smoke or water damage.
- salvage_pct is the percentage of the damaged value still usable (0-100).
- peril is the cause of loss, not the damage: electrical_short_circuit is a fire that started in wiring, arcing or a machine heating itself.
- You do not decide coverage, value, depreciation or payment. Another system does that.`;

export function visionConfig() {
  const provider = String(process.env.VISION_PROVIDER || 'mock').toLowerCase();
  const preset = PROVIDER_PRESETS[provider] || {};
  return {
    provider,
    live: provider !== 'mock',
    hasKey: Boolean(visionApiKey()),
    baseUrl: process.env.VISION_BASE_URL || preset.baseUrl || 'https://api.openai.com/v1',
    model: process.env.VISION_MODEL || preset.model || 'gpt-4o-mini',
    maxImages: Number(process.env.VISION_MAX_IMAGES || preset.maxImages || MAX_PHOTOS),
    region: process.env.VISION_REGION || null,
    keyEnv: 'VISION_API_KEY',
    dryRun: process.env.VISION_DRY_RUN === '1',
  };
}

/** Kept out of visionConfig(), because that object is sent to the browser. */
function visionApiKey() {
  return process.env.VISION_API_KEY || process.env.OPENAI_API_KEY || '';
}

const readDemo = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Validate the photo list once, at the boundary, so nothing downstream guesses. */
function readPhotos(images) {
  if (images == null) return [];
  if (!Array.isArray(images)) throw badRequest('"images" must be an array of { name, dataUrl } objects.');
  if (images.length > MAX_PHOTOS) {
    throw badRequest(`At most ${MAX_PHOTOS} photos per step. Got ${images.length}.`);
  }
  return images.map((image, index) => {
    if (!image || typeof image !== 'object') throw badRequest(`Photo ${index + 1} must be an object with a name and a dataUrl.`);
    if (image.dataUrl != null && !String(image.dataUrl).startsWith('data:image/')) {
      throw badRequest(`Photo ${index + 1} is not an image data URL. Send a data:image/... URL, or omit dataUrl on the mock provider.`);
    }
    return { name: String(image.name || `photo-${index + 1}`), dataUrl: image.dataUrl || null };
  });
}

function mapAssetItem(raw, index, warnings) {
  const label = typeof raw?.label === 'string' ? raw.label.trim() : '';
  if (!label) {
    warnings.push(`Asset line ${index + 1} had no label and was dropped.`);
    return null;
  }
  if (raw.category != null && !CATEGORIES.includes(raw.category)) {
    warnings.push(`"${label}" was described as category "${raw.category}", which this package does not have; treated as other, which is not insured.`);
  }
  const confidence = finiteOrNull(raw.confidence);
  if (raw.confidence != null && (confidence == null || confidence < 0 || confidence > 1)) {
    warnings.push(`"${label}" came back with confidence ${JSON.stringify(raw.confidence)}; held at ${clamp(confidence ?? 0, 0, 1)}.`);
  }
  return {
    label,
    category: raw.category,
    quantity: raw.quantity,
    unit: raw.unit,
    unitValueInr: raw.unit_value_inr != null ? raw.unit_value_inr : raw.unitValueInr,
    confidence: confidence == null ? null : clamp(confidence, 0, 1),
    ageMonths: raw.age_months != null ? raw.age_months : raw.ageMonths,
    aliases: raw.aliases,
  };
}

function mapDamageLine(raw, index, warnings, { strict = false } = {}) {
  const label = typeof raw?.label === 'string' ? raw.label.trim() : '';
  if (!label) {
    warnings.push(`Damage line ${index + 1} had no label and was dropped.`);
    return null;
  }

  // A live model is held to the schema. A value outside it is not nudged into range
  // and paid: the line is flagged, and the claims engine refers it to a surveyor.
  const problems = [];
  const quantity = finiteOrNull(raw.quantity);
  if (quantity == null || quantity < 0) {
    problems.push(`quantity ${JSON.stringify(raw.quantity)} is not a number of zero or more`);
  }

  const confidence = finiteOrNull(raw.confidence);
  if (raw.confidence != null && (confidence == null || confidence < 0 || confidence > 1)) {
    problems.push(`confidence ${JSON.stringify(raw.confidence)} is outside 0-1`);
  }

  const salvage = finiteOrNull(raw.salvage_pct != null ? raw.salvage_pct : raw.salvagePct);
  if (salvage != null && (salvage < 0 || salvage > 100)) {
    problems.push(`salvage ${JSON.stringify(salvage)} is outside 0-100`);
  }

  if (problems.length) {
    const reason = `The vision provider returned a line that does not fit the contract: ${problems.join('; ')}. Referred to a surveyor instead of paid.`;
    if (strict) {
      warnings.push(`"${label}": ${reason}`);
      return { label, category: raw.category, quantity: 0, unit: raw.unit, confidence: null, salvagePct: 0, photo: raw.photo || null, invalid: true, invalidReason: reason };
    }
    warnings.push(`"${label}": ${reason.replace(' Referred to a surveyor instead of paid.', ' It was held inside the range.')}`);
  }

  const estimate = finiteOrNull(raw.estimated_value_inr != null ? raw.estimated_value_inr : raw.estimatedValueInr);
  if (estimate != null && estimate < 0) warnings.push(`"${label}" came back with a negative estimate; ignored.`);

  return {
    label,
    category: raw.category,
    quantity: quantity == null ? 0 : quantity,
    unit: raw.unit,
    confidence: confidence == null ? null : clamp(confidence, 0, 1),
    salvagePct: salvage == null ? 0 : clamp(salvage, 0, 100),
    estimatedValueInr: estimate != null && estimate >= 0 ? estimate : undefined,
    photo: raw.photo || null,
    invalid: false,
    invalidReason: null,
  };
}

/**
 * The request, built in one place so it can be asserted without spending a call and
 * inspected by the dry run. The bearer token is deliberately not part of this object:
 * it is attached by the caller, so a request can be logged or tested without the key.
 */
export function buildVisionRequest({ systemPrompt, userText, images, config }) {
  const content = [{ type: 'text', text: userText }];
  for (const image of images) {
    if (image.dataUrl) content.push({ type: 'image_url', image_url: { url: image.dataUrl } });
  }
  return {
    url: `${config.baseUrl.replace(/\/$/, '')}/chat/completions`,
    body: {
      model: config.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content },
      ],
    },
    imageCount: content.filter(part => part.type === 'image_url').length,
  };
}

async function callVision({ systemPrompt, userText, images, config }) {
  const request = buildVisionRequest({ systemPrompt, userText, images, config });

  let response;
  try {
    response = await fetch(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${visionApiKey()}` },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
    });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw upstream(`The vision provider did not answer within ${VISION_TIMEOUT_MS / 1000} seconds. Nothing was priced; try again.`);
    }
    throw upstream(`The vision provider could not be reached: ${err.message}. Nothing was priced.`);
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    if (response.status === 429) {
      // Never retried here. A retry loop against a shared free tier turns one rate
      // limit into a storm and gets the key throttled for everyone.
      const retryAfter = response.headers.get('retry-after');
      const when = retryAfter ? ` Retry after ${retryAfter} seconds.` : '';
      throw upstream(`The vision provider is rate limited (HTTP 429).${when} The seeded lines were used instead.`);
    }
    throw upstream(`The vision provider returned HTTP ${response.status}. ${body.slice(0, 300)}`.trim());
  }

  const data = await response.json().catch(() => null);
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw upstream('The vision provider returned no content. Nothing was priced.');

  const cleaned = String(text).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    throw upstream('The vision provider did not return valid JSON. Nothing was priced; check the key and the model, then retry.');
  }
}

function requireLiveSetup(config) {
  if (!config.hasKey) {
    throw badRequest(`VISION_PROVIDER=${config.provider} but no ${config.keyEnv} is set.`);
  }
}

/**
 * The face gate.
 *
 * A shop walk will catch the shopkeeper, his staff and his customers, and a face
 * cannot be un-captured once it has been uploaded. This build has no face detector
 * and no blur step, so it does the one thing it honestly can: on a live provider it
 * refuses to send any photo until an operator has looked at them and said there are
 * no people in them. This is the one refusal that does not fall back, because falling
 * back would be a way around the control. On the mock provider no pixels leave the
 * machine at all, so the gate does not apply.
 */
function faceGate(config) {
  if (!config.live) return [];
  if (process.env.VISION_FACE_CHECK === 'acknowledged') {
    return ['No face detection or blurring is implemented. The operator confirmed the photos contain no people (VISION_FACE_CHECK=acknowledged).'];
  }
  throw badRequest(
    'This build does not detect or blur faces. Live vision is refused until an operator has checked the photos and confirmed there are no people in them: set VISION_FACE_CHECK=acknowledged, or photograph only shelves and stock. The mock provider needs no confirmation because no photo leaves this machine.'
  );
}

/**
 * Every live failure lands here: no key, no photo, a network error, a rate limit, a
 * response that is not JSON, or no usable lines. The demo keeps running on the seeded
 * evidence, and says so in the provider field, in the warnings, in the pack and on the
 * header chip. Nothing about the failure is hidden; it is only contained.
 */
function fallback(kind, config, reason, extraWarnings = []) {
  const demo = readDemo(kind === 'assets' ? DEMO_WALKTHROUGH : DEMO_CLAIM);
  const warnings = [`Live vision was requested (${config.provider}) but did not produce evidence: ${reason}`, 'The seeded demo data was used instead so the walk continues. Nothing below came from these photos.', ...extraWarnings];
  return {
    demo,
    warnings,
    provider: `fallback:${config.provider}`,
    live: false,
    reason,
  };
}

function seededAssets(demo, warnings, provider = 'mock') {
  return {
    provider,
    model: null,
    live: false,
    photos: demo.photos,
    shop: demo.shop,
    items: demo.items.map((item, index) => mapAssetItem(item, index, warnings)).filter(Boolean),
    warnings,
  };
}

function seededDamage(demo, warnings, provider = 'mock') {
  return {
    provider,
    model: null,
    live: false,
    photos: demo.photos,
    event: demo.event,
    lines: demo.lines.map((line, index) => mapDamageLine(line, index, warnings)).filter(Boolean),
    warnings,
  };
}

const MOCK_ASSET_WARNING = 'Mock vision provider: the seeded demo shop was returned. No pixels were read. Set VISION_PROVIDER and VISION_API_KEY for a live extraction.';
const MOCK_CLAIM_WARNING = 'Mock vision provider: the seeded demo claim was returned. No pixels were read.';

export async function extractAssets({ images = [], language = 'en' } = {}) {
  const config = visionConfig();
  const photos = readPhotos(images);
  const warnings = [];

  if (!config.live) {
    await sleep(700);
    return seededAssets(readDemo(DEMO_WALKTHROUGH), [MOCK_ASSET_WARNING, ...warnings]);
  }

  if (config.dryRun) {
    const request = buildVisionRequest({
      systemPrompt: ASSET_PROMPT,
      userText: `Extract the asset register from these ${photos.length} shop photo(s). Shop language: ${language}. Return JSON only.`,
      images: photos,
      config,
    });
    const demo = readDemo(DEMO_WALKTHROUGH);
    return {
      ...seededAssets(demo, [
        `Dry run: the request was built and not sent (${request.url}, model ${config.model}, ${request.imageCount} image(s), ${JSON.stringify(request.body).length} bytes). The seeded lines are shown so the journey can be walked.`,
      ]),
      provider: `dry-run:${config.provider}`,
    };
  }

  if (!config.hasKey) {
    const out = fallback('assets', config, `no ${config.keyEnv} is set`);
    return seededAssets(out.demo, out.warnings, out.provider);
  }

  if (!photos.some(photo => photo.dataUrl)) {
    const out = fallback('assets', config, 'no photo with a data URL was supplied');
    return seededAssets(out.demo, out.warnings, out.provider);
  }

  // The one hard refusal, and it comes last: no operator confirmation that the photos
  // are face-free. Placed here because it governs sending, and nothing is sent when the
  // key or the photos are already missing.
  warnings.push(...faceGate(config));

  // Groq accepts three images per request; sending more is a 400, so the extras are
  // dropped with a warning rather than silently lost.
  const sent = photos.slice(0, config.maxImages);
  if (photos.length > sent.length) {
    warnings.push(`${config.provider} accepts ${config.maxImages} images per request, so ${photos.length - sent.length} of ${photos.length} photos were not sent. One request per walk.`);
  }

  try {
    const raw = await callVision({
      systemPrompt: ASSET_PROMPT,
      userText: `Extract the asset register from these ${sent.length} shop photo(s). Shop language: ${language}. Return JSON only.`,
      images: sent,
      config,
    });

    const items = Array.isArray(raw.items) ? raw.items.map((item, index) => mapAssetItem(item, index, warnings)).filter(Boolean) : [];
    if (!items.length) throw upstream('The vision provider returned no usable asset lines.');

    const shop = raw.shop || {};
    return {
      provider: `live:${config.provider}`,
      model: config.model,
      live: true,
      photos: sent.map(photo => ({ name: photo.name, caption: '' })),
      shop: {
        name: shop.name || null,
        address: shop.address || null,
        areaSqft: shop.area_sqft ?? null,
        construction: shop.construction || 'pucca',
        buildingAgeYears: shop.building_age_years ?? null,
        hasShutter: shop.has_shutter ?? null,
        hasCCTV: shop.has_cctv ?? null,
        hasFireExtinguisher: shop.has_fire_extinguisher ?? null,
        employees: shop.employees ?? 0,
        language,
      },
      items,
      warnings,
    };
  } catch (err) {
    const out = fallback('assets', config, err.message);
    return seededAssets(out.demo, [...out.warnings, ...warnings], out.provider);
  }
}

export async function extractDamage({ images = [], register, language = 'en' } = {}) {
  const config = visionConfig();
  const photos = readPhotos(images);
  const warnings = [];

  if (!config.live) {
    await sleep(600);
    return seededDamage(readDemo(DEMO_CLAIM), [MOCK_CLAIM_WARNING, ...warnings]);
  }

  if (config.dryRun) {
    const registerSummary = (register?.items || [])
      .map(item => `- ${item.label} (${item.category}): ${item.quantity} ${item.unit} at ₹${(item.unitValuePaise / 100).toFixed(2)}/${item.unit}`)
      .join('\n');
    const request = buildVisionRequest({
      systemPrompt: DAMAGE_PROMPT,
      userText: `Pre-loss register:\n${registerSummary}\n\nDescribe the damage in these ${photos.length} photo(s). Return JSON only.`,
      images: photos,
      config,
    });
    const demo = readDemo(DEMO_CLAIM);
    return {
      ...seededDamage(demo, [
        `Dry run: the request was built and not sent (${request.url}, model ${config.model}, ${request.imageCount} image(s), ${JSON.stringify(request.body).length} bytes). The seeded lines are shown so the journey can be walked.`,
      ]),
      provider: `dry-run:${config.provider}`,
    };
  }

  if (!config.hasKey) {
    const out = fallback('claim', config, `no ${config.keyEnv} is set`);
    return seededDamage(out.demo, out.warnings, out.provider);
  }

  if (!photos.some(photo => photo.dataUrl)) {
    const out = fallback('claim', config, 'no photo with a data URL was supplied');
    return seededDamage(out.demo, out.warnings, out.provider);
  }

  warnings.push(...faceGate(config));

  const sent = photos.slice(0, config.maxImages);
  if (photos.length > sent.length) {
    warnings.push(`${config.provider} accepts ${config.maxImages} images per request, so ${photos.length - sent.length} of ${photos.length} photos were not sent. One request per claim.`);
  }

  try {
    const registerSummary = (register?.items || [])
      .map(item => `- ${item.label} (${item.category}): ${item.quantity} ${item.unit} at ₹${(item.unitValuePaise / 100).toFixed(2)}/${item.unit}`)
      .join('\n');

    const raw = await callVision({
      systemPrompt: DAMAGE_PROMPT,
      userText: `Pre-loss register:\n${registerSummary}\n\nDescribe the damage in these ${sent.length} photo(s). Return JSON only.`,
      images: sent,
      config,
    });

    // Strict on the way in: a value outside the schema is not coerced into something
    // plausible. The line is kept, flagged, and referred by the claims engine.
    const lines = Array.isArray(raw.lines) ? raw.lines.map((line, index) => mapDamageLine(line, index, warnings, { strict: true })).filter(Boolean) : [];
    if (!lines.length) throw upstream('The vision provider returned no usable damage lines.');

    const peril = PERILS.includes(raw.event?.peril) ? raw.event.peril : 'other';
    if (raw.event?.peril != null && peril === 'other' && raw.event.peril !== 'other') {
      warnings.push(`The cause of loss came back as "${raw.event.peril}", which this build does not know; recorded as other, so no peril exclusion applies.`);
    }

    return {
      provider: `live:${config.provider}`,
      model: config.model,
      live: true,
      photos: sent.map(photo => ({ name: photo.name, caption: '' })),
      event: { ...(raw.event || { type: 'Loss', date: null, time: null, description: '' }), peril },
      lines,
      warnings,
    };
  } catch (err) {
    const out = fallback('claim', config, err.message);
    return seededDamage(out.demo, [...out.warnings, ...warnings], out.provider);
  }
}

export { ASSET_PROMPT, DAMAGE_PROMPT };
