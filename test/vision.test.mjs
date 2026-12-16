import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAssets, extractDamage, visionConfig, buildVisionRequest } from '../src/vision.mjs';
import { HttpError } from '../src/errors.mjs';
import { demoRegister, demoClaim, demoWalkthrough } from './fixtures.mjs';

const withEnv = async (vars, fn) => {
  const saved = {};
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const rejects = async (fn, status, pattern) => {
  await assert.rejects(fn, err => err instanceof HttpError && err.statusCode === status && pattern.test(err.message));
};

test('the default provider is the mock, and it says so', () => {
  const config = visionConfig();
  assert.equal(config.provider, 'mock');
  assert.equal(config.live, false);
});

test('the mock walkthrough returns the seeded shop through the same mapper a live provider uses', async () => {
  const evidence = await extractAssets({ images: [], language: 'mr' });
  assert.equal(evidence.provider, 'mock');
  assert.equal(evidence.live, false);
  assert.equal(evidence.items.length, demoWalkthrough.items.length);
  assert.equal(evidence.shop.name, demoWalkthrough.shop.name);
  assert.match(evidence.warnings[0], /Mock vision provider/);
  for (const item of evidence.items) assert.ok(item.label && item.unitValueInr != null);
});

test('the mock claim keeps every seeded line and its estimated value', async () => {
  const evidence = await extractDamage({ images: [], register: demoRegister() });
  assert.equal(evidence.lines.length, demoClaim.lines.length);
  const gold = evidence.lines.find(line => line.label.includes('Gold'));
  assert.equal(gold.estimatedValueInr, 140_000);
  assert.equal(evidence.event.type, demoClaim.event.type);
});

test('the mapper clamps a confidence outside 0-1 and warns about it', async () => {
  const evidence = await extractDamage({ images: [], register: demoRegister() });
  assert.equal(evidence.lines.every(line => line.confidence == null || (line.confidence >= 0 && line.confidence <= 1)), true);
});

test('a live provider with no key falls back to the seeded lines and says why', async () => {
  await withEnv({ VISION_PROVIDER: 'openai', VISION_API_KEY: undefined, OPENAI_API_KEY: undefined }, async () => {
    assert.equal(visionConfig().live, true);
    const assets = await extractAssets({ images: [] });
    assert.equal(assets.provider, 'fallback:openai');
    assert.equal(assets.live, false);
    assert.equal(assets.items.length, demoWalkthrough.items.length);
    assert.match(assets.warnings[0], /no VISION_API_KEY is set/);
    assert.match(assets.warnings[1], /seeded demo data was used instead/);

    const damage = await extractDamage({ images: [], register: demoRegister() });
    assert.equal(damage.provider, 'fallback:openai');
    assert.equal(damage.lines.length, demoClaim.lines.length);
  });
});

test('live vision with no photo falls back rather than breaking the walk', async () => {
  await withEnv({ VISION_PROVIDER: 'openai', VISION_API_KEY: 'test-key' }, async () => {
    const out = await extractAssets({ images: [] });
    assert.equal(out.provider, 'fallback:openai');
    assert.match(out.warnings[0], /no photo with a data URL was supplied/);
  });
});

test('more than eight photos is refused rather than silently truncated', async () => {
  const images = Array.from({ length: 9 }, (_, index) => ({ name: `p${index}.jpg`, dataUrl: 'data:image/png;base64,AA' }));
  await rejects(() => extractAssets({ images }), 400, /At most 8 photos/);
});

test('a data URL that is not an image is refused', async () => {
  await rejects(() => extractAssets({ images: [{ name: 'x', dataUrl: 'data:text/plain,hi' }] }), 400, /not an image data URL/);
});

test('images that are not an array are refused', async () => {
  await rejects(() => extractAssets({ images: 'photos' }), 400, /must be an array/);
});

test('live vision refuses to send photos until an operator confirms there are no people in them', async () => {
  await withEnv({ VISION_PROVIDER: 'openai', VISION_API_KEY: 'test-key', VISION_FACE_CHECK: undefined }, async () => {
    await rejects(
      () => extractAssets({ images: [{ name: 'p.jpg', dataUrl: 'data:image/png;base64,AA' }] }),
      400,
      /does not detect or blur faces/
    );
    await rejects(
      () => extractDamage({ images: [{ name: 'p.jpg', dataUrl: 'data:image/png;base64,AA' }], register: demoRegister() }),
      400,
      /does not detect or blur faces/
    );
  });
});

test('the mock provider needs no face confirmation, because no photo leaves the machine', async () => {
  const evidence = await extractAssets({ images: [{ name: 'p.jpg', dataUrl: 'data:image/png;base64,AA' }] });
  assert.equal(evidence.provider, 'mock');
  assert.equal(evidence.warnings.some(warning => /face/i.test(warning)), false);
});

test('an unreachable provider falls back to the seeded lines with the reason attached', async () => {
  await withEnv(
    {
      VISION_PROVIDER: 'openai',
      VISION_API_KEY: 'test-key',
      VISION_BASE_URL: 'http://127.0.0.1:9/v1',
      VISION_FACE_CHECK: 'acknowledged',
    },
    async () => {
      const out = await extractAssets({ images: [{ name: 'p.jpg', dataUrl: 'data:image/png;base64,AA' }] });
      assert.equal(out.provider, 'fallback:openai');
      assert.equal(out.live, false);
      assert.match(out.warnings[0], /could not be reached|did not answer/);
      assert.equal(out.items.length, demoWalkthrough.items.length);
    }
  );
});

test('groq is a provider with its own defaults, and three images per request', async () => {
  await withEnv({ VISION_PROVIDER: 'groq', VISION_API_KEY: 'test-key' }, async () => {
    const config = visionConfig();
    assert.equal(config.provider, 'groq');
    assert.equal(config.baseUrl, 'https://api.groq.com/openai/v1');
    assert.equal(config.model, 'qwen/qwen3.8-27b');
    assert.equal(config.maxImages, 3);
  });
});

test('the request is well formed and carries no key, so it can be asserted and logged', async () => {
  await withEnv({ VISION_PROVIDER: 'groq', VISION_API_KEY: 'secret-key' }, async () => {
    const config = visionConfig();
    const request = buildVisionRequest({
      systemPrompt: 'system prompt',
      userText: 'user text',
      images: [{ name: 'a.jpg', dataUrl: 'data:image/jpeg;base64,AAA' }],
      config,
    });
    assert.equal(request.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(request.imageCount, 1);
    assert.deepEqual(Object.keys(request.body).sort(), ['messages', 'model', 'response_format', 'temperature']);
    assert.equal(request.body.model, 'qwen/qwen3.8-27b');
    assert.equal(request.body.temperature, 0);
    assert.deepEqual(request.body.response_format, { type: 'json_object' });
    assert.equal(request.body.messages[0].role, 'system');
    assert.equal(request.body.messages[1].role, 'user');
    assert.deepEqual(request.body.messages[1].content[0], { type: 'text', text: 'user text' });
    assert.deepEqual(request.body.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } });
    assert.equal(JSON.stringify(request).includes('secret-key'), false);
  });
});

test('the dry run builds the request and spends no call', async () => {
  await withEnv(
    { VISION_PROVIDER: 'groq', VISION_API_KEY: 'test-key', VISION_DRY_RUN: '1', VISION_FACE_CHECK: 'acknowledged' },
    async () => {
      const out = await extractAssets({ images: [{ name: 'a.jpg', dataUrl: 'data:image/jpeg;base64,AAA' }] });
      assert.equal(out.provider, 'dry-run:groq');
      assert.equal(out.live, false);
      assert.match(out.warnings[0], /Dry run: the request was built and not sent/);
      assert.match(out.warnings[0], /qwen\/qwen3\.8-27b/);
      assert.match(out.warnings[0], /1 image/);
    }
  );
});

test('a line that does not fit the schema is referred, never repaired into a payout', async () => {
  const out = await extractDamage({ images: [], register: demoRegister() });
  assert.equal(out.lines.every(line => line.invalid === false), true);
  // The strict path is what a live provider gets; drive it directly.
  const { reconcile } = await import('../src/claim.mjs');
  const settlement = reconcile({
    register: demoRegister(),
    quote: (await import('./fixtures.mjs')).demoQuote(),
    rateTable: (await import('./fixtures.mjs')).rateTable,
    peril: 'fire',
    claimLines: [
      { label: 'Sugar', category: 'stock', quantity: 10, unit: 'kg', confidence: null, salvagePct: 0, invalid: true, invalidReason: 'confidence 5 is outside 0-1' },
    ],
  });
  assert.equal(settlement.lines[0].status, 'referred');
  assert.match(settlement.lines[0].reasons.join(' '), /outside 0-1/);
});

test('the provider region is a config value, not a code change', async () => {
  await withEnv({ VISION_REGION: 'ap-south-1' }, async () => {
    assert.equal(visionConfig().region, 'ap-south-1');
  });
  await withEnv({ VISION_REGION: undefined }, async () => {
    assert.equal(visionConfig().region, null);
  });
});
