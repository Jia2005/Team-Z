# Dukaan Shield

Insurance for a small Indian shop, built on a record of what is in the shop. Written in JavaScript for Node 18 or newer, with no dependencies, no build step and no framework.

A prototype for the Paytm Build for India AI Hackathon (devSemble, Mumbai, 20 December 2026).

**The product.** A shopkeeper walks his shop once with a phone. The photos become a pre-loss asset register: every line, a quantity, a replacement value, a confidence. That register is the merchant's own statement, confirmed line by line. A filed shop package is priced off it by deterministic code. When a fire happens, the damage photos are reconciled against the same register, and the claim comes out as a pack with an audit trail and one human approval.

**The split that matters.** The model does one thing: it turns photos into structured evidence. It never sets a price, a rate, a section or a payout formula. Code applies the register's own values and a versioned rate table, in integer paise. Delete the model and there is no register; keep the model and it still cannot move a rupee.

---

## Run it

```bash
cd dukaan-shield
npm start            # node server.mjs — nothing to install
# open http://localhost:4173
```

Requires Node 18.17 or newer. There is no `npm install`: zero dependencies, no build step.

It runs cold with no API key. A seeded demo shop (Shree Ganesh Kirana, Kothrud, Pune) and a seeded fire claim are built in, so the whole journey presents offline.

```bash
npm test             # 162 checks: money, state machine, audit chain, and a real server over HTTP
bash scripts/flow.sh # the same six steps with curl and jq, against a server you started
```

`npm test` starts its own server on an ephemeral port, drives all six steps over HTTP, and shuts it down. It needs nothing running.

Deep links work while presenting: `http://localhost:4173/?s=<session-id>&step=3`.

---

## What is mocked and what is live

| Piece | Status in this build |
|---|---|
| The photographs in `demo/photos/` | **Openly licensed, not a customer's shop.** Six CC BY-SA photographs of Indian shops from Wikimedia Commons, credited in `demo/photos/LICENSES.md` and used only to exercise the live path. The seeded shop itself is invented. |
| Vision (walkthrough and damage) | **Mock by default.** Returns `data/demo/walkthrough.json` and `data/demo/claim.json`; it reads no pixels. Set `VISION_PROVIDER` and `VISION_API_KEY` and the same interface calls a real multimodal model. `groq`, `openai` and `gemini` are presets; anything OpenAI-compatible works through `VISION_BASE_URL`. |
| Live vision that fails | **Falls back, visibly.** No key, no photo, a network error, a rate limit or an unparseable answer all return the seeded lines with `provider: "fallback:<name>"` and the reason in `warnings`; the header chip reads `vision unavailable · seeded lines`. The one thing that does not fall back is the face gate. |
| Face detection or blurring | **Not built.** On a live provider the build refuses to send any photo until an operator sets `VISION_FACE_CHECK=acknowledged`. On the mock, no photo leaves the machine. |
| Rating engine | **Live code.** `src/pricing.mjs`, integer paise, versioned table in `data/rate-table.json`, validated at startup. |
| Claim reconciliation, depreciation, salvage, average clause, excess | **Live code.** `src/claim.mjs`. |
| Register matching (claim line to register line) | **Live code.** Token overlap plus the register's own aliases. No embeddings, no model call. |
| Audit trail | **Live code.** SHA-256 hash chain, verified on demand, with the consent and confirmation records inside it. |
| Insurer, policy issuance, payment, KYC, surveyor handoff | **Not built.** No insurer API is called. Nothing is bound and nothing is paid. |
| Consent withdrawal and erasure | **Built.** `POST /api/session/:id/withdraw` deletes the session, its photos, the register and its file, and writes a receipt into an append-only erasure log. If a claim was approved, the claim pack survives as the insurer's record and the screen says so. Retention periods are still policy, not code. |
| Auth, multi-tenant storage | **Not built.** Sessions are a `Map` in memory, mirrored to `runtime/` as JSON. Single-user demo. |

The mock is honest about itself: the header chip reads `vision mock`, the walkthrough badge reads `Seeded demo lines`, the walkthrough screen says the tiles are stand-ins, and every API response carries `provider: "mock"`. A live provider with no key is refused, never quietly downgraded to the seeded data.

### Plugging in a real key

```bash
# Groq (free tier: 30 requests a minute, 8k tokens a minute)
VISION_PROVIDER=groq VISION_API_KEY=gsk_... VISION_FACE_CHECK=acknowledged npm start

# Anything else OpenAI-compatible
VISION_PROVIDER=openai VISION_API_KEY=sk-... VISION_MODEL=gpt-4o-mini VISION_FACE_CHECK=acknowledged npm start
```

Groq's preset is `qwen/qwen3.8-27b` at `https://api.groq.com/openai/v1`, which accepts three images per request and bills each at 2048 tokens, so a walk sends at most three stills in one request and the extras are named in a warning. Stills are resized to a 1024-pixel long edge in the browser before upload. A 429 is never retried: the `retry-after` is quoted in the warning and the seeded lines are used, because a retry loop against a shared free tier turns one rate limit into a storm. `VISION_DRY_RUN=1` builds the request, shows its shape on screen and spends no call.

`VISION_BASE_URL` accepts any OpenAI-compatible chat-completions endpoint, so Gemini's compatibility endpoint and OpenRouter work without a code change. `VISION_REGION` records where the provider processes the images; it is a config value, not a code change, because the insurer's record-localisation duty makes the region a real question. `VISION_MAX_IMAGES` overrides the per-request image cap if you move to a model that accepts more.

The prompts live in `src/vision.mjs` (`ASSET_PROMPT`, `DAMAGE_PROMPT`). They demand strict JSON and forbid the model from valuing, deciding coverage or paying anything. Temperature is 0. See `.env.example`.

---

## The journey, screen by screen

1. **Notice, then consent.** A versioned notice in English, Hindi or Marathi: what is captured, why, who receives it, how to withdraw, how long it is kept, how to complain. Below it the consent statement. The box starts unticked; the server refuses the record unless the merchant ticked it and the request names the notice version the screen was showing.
2. **Walkthrough.** Up to eight photos (real uploads accepted) become structured lines with quantity, unit, replacement value and a per-line confidence. Warnings from the extraction step are shown, not swallowed.
3. **Register.** Every line is editable by the owner and every line has to be reviewed before the register can be frozen: ticked individually, edited, or affirmed with the rest in one action. A correction is saved and audited the moment it is typed. Confirming records how many lines were edited, how many were ticked and how many were affirmed in bulk, with a digest over every line including its confidence. The hash is the contract; the quote and the claim both cite it.
4. **Cover and price.** Sum insured 100/90/80%, burglary and breakdown add-ons, policy excess, liability limit. The premium table, the rating trace and the quote fingerprint are all on screen.
5. **Claim.** Damage photos become descriptions of damage only. Nothing on that screen has a rupee value.
6. **Approval.** One screen: net payable, a reason against every line, the referred lines, the approver's name. Approving writes the claim pack and binds the settlement to its digest. It does not pay.

### The money rules, in the open

- Everything is **integer paise**. Rates are basis points. Rounding is half-up at defined steps, in one function (`src/util.mjs`).
- **Rating:** section sum insured × section rate, then the shop-fact loadings (no fire extinguisher +10%, building over 20 years +5%, no shutter +15% on burglary, CCTV −5% on burglary), then the excess factor on the rated sections, then the insurer's minimum premium, then 18% GST.
- **The minimum premium is a rule, not a fudge, and here is the whole of it.** The published market for a shop policy is about 0.055% of sum insured; a straight percentage at this shop's sum insured gives about ₹400, and no insurer writes a shop policy for that. So the demo applies a minimum premium instead: the rates produce ₹1,045.17, the floor is ₹1,000, and this sample therefore sits just above the floor. The floor stops binding at about 92% of this register's sum insured, which is why 90% and 80% cover cost the same ₹1,180. The floor is `minimumPremiumPaise` in the rate table, and both the trace and the cover table show it as its own line.
- **Claim:** match to the register, cap at the registered quantity, depreciate by asset class and age, deduct salvage, apply the average clause per section if underinsured, cap at the section sum insured, then deduct the higher of the fixed excess and 5% of the indemnity.
- **The register decides the section and the depreciation band.** If the photos call a fixture "equipment", the register still wins, and the line says so. The photo's own category is kept for the record and never overrides the contract.
- **A product exclusion is a coverage question, not a valuation.** When the cause of loss is an electrical short circuit, equipment lines are referred, because the standard shop package excludes damage to a machine from its own short circuit, arcing or self-heating. The exclusion lives in the rate table (`claimRules.machineryExclusion`), not in code.
- **Anything the code cannot justify is referred to a surveyor** rather than paid: no matching register line, photo confidence under 60%, a category outside the package, a section not in force, a line caught by a product exclusion.
- **Inputs are checked, not corrected.** A sum insured outside 80/90/100, an excess not on the table, a liability limit outside ₹1–100 lakh, a non-numeric quantity, an unknown line id, a field the API does not accept: all refused with a 400 that names the problem. Nothing is silently replaced with a default.
- **Cover changes invalidate what depended on it.** Re-pricing clears a reconciliation computed against the old cover, and once a claim is approved nothing behind it can change.
- **The approval is bound to the number it approved.** The settlement carries a digest, the approval stores it, and the claim pack recomputes it and refuses to describe itself as approved if it has moved.

### The seeded numbers

| | |
|---|---|
| Register | 23 lines, ₹4,21,290 insurable (stock ₹1,93,090 · fixtures ₹70,000 · equipment ₹1,40,200 · glass ₹18,000) |
| Premium at 100% SI, burglary on, ₹2,500 excess, ₹5 lakh liability | rated ₹1,045.17, above the ₹1,000 floor, + GST ₹188.13 = **₹1,233.30 a year, ₹102.78 a month** |
| Same at 80% SI | the rated premium falls to ₹932.13, under the insurer's floor, so the **₹1,000 minimum applies: ₹1,180.00 a year, ₹98.33 a month** |
| Claim, same cover | gross ₹62,120 − depreciation ₹3,500 − salvage ₹2,192 = ₹56,428 admissible; excess ₹2,821.40; **net ₹53,606.60** |
| Same claim at 80% SI | average clause bites at 80% per section, and the fixed ₹2,500 excess is the larger one → **net ₹42,642.40** |
| Referred to a surveyor | three lines, ₹1,84,000 estimated: the deep freezer (the product excludes a machine's own short circuit), cigarettes (photo confidence 44%), gold ornaments (no register line) |

Every number in this table is asserted in `test/`, so a change to the code or the data fails the build rather than quietly making this page wrong.

---

## Layout

```
dukaan-shield/
  server.mjs              HTTP wiring only: routes, persistence, process lifecycle
  src/
    session.mjs           the journey: six steps, their guards, and what each records
    http.mjs              transport helpers: JSON bodies, static files, size limits
    errors.mjs            HttpError and its constructors; one place decides what a client is told
    pricing.mjs           deterministic rating engine, trace and quote fingerprint
    claim.mjs             matcher, valuation, average clause, indemnity, settlement digest
    pack.mjs              the claim pack document
    register.mjs          normalisation, section totals, register hash, depreciation bands
    rate-table.mjs        loads and validates the rate table before the server listens
    audit.mjs             append-only hash chain and its verifier
    erasure.mjs           the withdrawal receipt log, hash-chained
    vision.mjs            the only model call: one interface, mock and live providers, face gate
    consent.mjs           versioned notice and consent statement, en / hi / mr
    util.mjs              integer paise, rounding, canonical JSON, SHA-256, Indian money format
  data/rate-table.json    the rate table, versioned, in basis points
  data/demo/*.json        seeded shop walkthrough and seeded claim
  demo/photos/            six openly licensed photographs of Indian shops, with LICENSES.md
  public/                 the UI: vanilla ES modules, no framework, no build
    js/app.js             boot, render, the actions the screens dispatch
    js/steps/*.js         one module per screen
    js/{state,ui,api,format}.js
  test/                   162 checks, run by `node --test`
  docs/architecture.md    how to read this code
  docs/compliance.md      what is implemented, what is documented, what is neither
  docs/what-a-judge-will-find.md   one page, for the two minutes before stage
  docs/demo-script.md     a two-minute run for stage
  scripts/flow.sh         the six steps over HTTP, for a human demo
  runtime/                session JSON, claim packs, erasure log (gitignored)
```

### API

`GET /api/health` · `GET /api/consent` · `GET /api/rate-table` · `POST /api/session` ·
`GET /api/session/:id` · `POST /api/session/:id/consent` · `POST /api/session/:id/walkthrough` ·
`POST /api/session/:id/register/edit` · `POST /api/session/:id/register/affirm` · `POST /api/session/:id/register/lock` · `POST /api/session/:id/quote` ·
`POST /api/session/:id/claim/extract` · `POST /api/session/:id/claim/reconcile` · `POST /api/session/:id/claim/approve` ·
`POST /api/session/:id/withdraw` · `GET /api/session/:id/pack.md` · `GET /api/session/:id/audit` · `GET /api/erasure-log`

Every POST takes a JSON object and answers `{ error: "..." }` with a 400, 404, 409 or 413 when it cannot do what was asked. A 500 means a bug and carries no internals.

---

## Tests

`npm test` runs `node --test` over `test/`, using only the standard library. 162 checks, about five seconds, no server to start.

- `register.test.mjs` register totals, hash stability, and the hash moving only when a money field moves.
- `pricing.test.mjs` every section premium hand-computed, the trace, the fingerprint, each cover option, and every rejection.
- `claim.test.mjs` the ₹53,606.60 settlement line by line, the machinery exclusion, the average clause, the excess rule, and the clamps that stop a bad number becoming a payout.
- `audit.test.mjs` the chain verifies, and each way of tampering with it is caught at the right entry.
- `vision.test.mjs` the mock's honesty, the face gate, the fallback on every kind of live failure, the Groq preset, the request body asserted field by field with no key in it, the dry run, and the strict schema path that refers a line instead of repairing it.
- `journey.test.mjs` the six steps in order, every guard, what each step records, withdrawal and erasure, and that an approved claim cannot change underneath its approval.
- `money.test.mjs` rounding in both directions, a product past 2^53, the average clause at exactly 80%, the order of the excess and the average clause, zero and negative quantities, and every way a rate table can be broken.
- `http.test.mjs` a real child process on an ephemeral port: all six steps, the pack, the audit endpoint, and every error path including a 17 MB body.

Tests name the behaviour they prove and assert exact numbers rather than shapes, so a wrong rupee is a red test.

---

## Compliance posture

The DPDP Act 2023 is in force; its substantive duties commence in May 2027. This build is written to that standard where it can be, and says plainly where it cannot. `docs/compliance.md` lists, item by item, what the code does, what is a written policy with no code behind it, and what is not started.

The short version: notice and versioned consent exist and are in the audit chain; every line is affirmed before the register can be frozen, with the three counts recorded; withdrawal and erasure work and leave a verifiable receipt; faces are gated but not detected; retention enforcement and the grievance route are documented and not built; nothing in the demo claims an accuracy, an acceptance rate or a settlement speed; nothing on screen binds cover or pays a claim.

---

## Honest limits

- The rate table is illustrative, not a filed product. Real rates come from the insurer's filed shop package.
- Vision on real photos has not been benchmarked here. The interface, prompts and JSON contract are ready for a key; the accuracy number is what a pilot would measure.
- No insurer, payment, KYC or surveyor integration. The approval screen is a human gate, not a payout, and no cover is bound.
- Only one product exclusion is modelled, the machinery one. The standard package has others (bullion and precious stones unless declared, for instance) and the build refers those lines by category rather than by peril.
- Employee cover is charged per head with no sum insured attached. The benefit has to come from the insurer's filed wording; the build prices the charge and cannot describe the cover.
- Single-tenant, in-memory sessions; not hardened for production.

---

## What we would say to the judges

- The register is the product. No register, no underwriting, and no claim file that survives an argument.
- The model is load-bearing exactly once: turning a shop into structured evidence. It never sets a price, a rate, a section or a payout formula.
- Commercial lines are the gap Paytm's own brief names. Paytm Insurance Broking is an IRDAI direct broker, so this distributes an insurer's filed shop package with no new filing. A new add-on or a parametric trigger would be the insurer's filing, not ours.
- An uninsured shop that burns becomes a defaulted merchant loan. Cover is good for the book Paytm is already growing. The register is the merchant's record and goes to the insurer he is quoted with, nowhere else.
