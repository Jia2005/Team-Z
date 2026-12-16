# Dukaan Shield 🛡️

### Insurance that starts before the loss.

**Dukaan Shield** is an AI-assisted shop insurance platform designed to make financial protection more accessible to India's small merchants.

It transforms a simple shop walkthrough into a structured pre-loss asset register, helping merchants understand what they own, explore appropriate insurance cover, and maintain a reliable reference for future claims.

Built for the **Paytm Build for India AI Hackathon 2026**.


## The idea

Millions of small Indian shops operate with valuable inventory, fixtures and equipment, yet many lack a structured record of their assets.

When a loss occurs, establishing what was present, how much it was worth and what was damaged can become a difficult process.

Traditional insurance experiences often begin with the policy. Dukaan Shield proposes a different starting point: **the shop itself.**

Through a guided digital walkthrough, merchants can document their assets, review an organised inventory and explore indicative insurance cover.

The same asset register is designed to support two important moments:

- **Before a loss:** Asset documentation, valuation and insurance onboarding.
- **After a loss:** A pre-loss reference for damage assessment and claim documentation.

One record. Two critical moments. Better-informed protection.

## Why Dukaan Shield for Paytm?

Dukaan Shield is designed to extend Paytm's merchant ecosystem beyond payments and everyday business transactions into financial protection.

By embedding insurance into a merchant's existing digital journey, Paytm can explore a new opportunity to strengthen merchant relationships and expand its financial-services offering.

| Opportunity | Potential value for Paytm |
|---|---|
| Embedded insurance | Introduces protection within existing merchant journeys. |
| Merchant engagement | Creates additional reasons for merchants to interact with Paytm. |
| Distribution | Uses an established merchant ecosystem to explore insurance reach. |
| Revenue opportunity | Enables an insurance distribution model through approved commission arrangements. |
| Merchant financial resilience | Helps merchants document assets and explore protection against business losses. |
| Financial ecosystem growth | Creates opportunities to connect payments, merchant services and insurance. |

**The larger vision:** Make business protection a natural part of running a small shop, rather than something merchants consider only after a loss.

## How it works

Dukaan Shield follows a six-step merchant journey.

### 1. Capture the shop

A guided walkthrough allows merchants to photograph their shop, stock, fixtures and equipment.

### 2. Build the asset register

AI-assisted extraction converts visual information into structured inventory lines containing asset descriptions, quantities, estimated replacement values and confidence indicators.

### 3. Merchant confirmation

The merchant can review, edit and confirm individual asset entries before the register is finalised.

### 4. Explore insurance cover

A deterministic rating engine calculates an indicative premium using the asset register, selected coverage, policy options and a versioned rate table.

### 5. Document a loss

Damage information can be compared against the pre-loss register to identify matching assets, estimate admissible losses and flag items requiring further assessment.

### 6. Prepare the claim assessment

The platform generates an itemised claim assessment pack with calculations, supporting explanations and an audit trail. The insurer retains responsibility for coverage and final claim decisions.

## What makes it different?

### One asset register. Two critical moments.

**Before the loss**

- Guided asset documentation.
- Structured inventory.
- Indicative asset valuation.
- Insurance cover exploration.

**After the loss**

- Damage information extraction.
- Register-to-claim matching.
- Item-wise loss assessment.
- Supporting claim documentation.

The asset register connects both stages, creating continuity between insurance onboarding and the eventual assessment of a loss.

### AI-assisted, calculation-driven

Dukaan Shield separates information extraction from financial decision-making.

The AI layer assists with converting photographs into structured information. Deterministic application logic handles asset categorisation, rating, depreciation, coverage rules and claim calculations.

This separation makes financial calculations explainable, repeatable and independently testable.

## Product capabilities

| Module | Capabilities |
|---|---|
| Merchant onboarding | Guided shop walkthrough and consent-based information capture. |
| AI vision | Structured asset and damage information extraction. |
| Asset register | Editable inventory, category mapping, valuation and confirmation. |
| Insurance rating | Configurable rate tables, coverage options and itemised premium calculations. |
| Claim assessment | Register matching, depreciation, salvage, average clause and excess calculations. |
| Audit trail | Hash-chained records and verifiable event history. |
| Claim documentation | Itemised assessment pack with calculation explanations. |
| Privacy controls | Versioned consent, withdrawal and erasure workflows. |

### Core design principles

**1. Deterministic financial calculations**

Premiums and claim calculations are handled through defined business rules rather than model-generated financial decisions.

**2. Explainable rating**

Every premium includes an itemised rating trace showing how the amount was calculated.

**3. Register-backed assessment**

Claim matching uses the confirmed asset register as its reference, with unmatched or uncertain items referred for further assessment.

**4. Traceability**

Register versions, consent records, calculations and approvals are connected through cryptographic hashes and audit records.

**5. Merchant control**

The merchant can review and correct the inventory before confirming the final asset register.


## Financial calculation methodology

Dukaan Shield uses a configurable rating engine and a structured claim reconciliation process.

### Premium calculation

The rating engine considers:

- Section-wise sum insured.
- Applicable base rates.
- Shop-specific risk loadings.
- Selected coverage and add-ons.
- Policy excess.
- Minimum premium.
- Applicable GST.

All monetary calculations use integer paise with defined rounding rules.

### Claim assessment

The claim engine follows a defined sequence:

1. Match the reported damage to the asset register.
2. Cap quantities against registered quantities.
3. Calculate admissible loss.
4. Apply depreciation by asset category and age.
5. Deduct applicable salvage.
6. Apply the average clause where underinsurance exists.
7. Apply the relevant section limits and policy excess.
8. Refer uncertain, unmatched or excluded items for further assessment.

Each assessment retains an explanation for the resulting calculation.

## Running the project locally

### Prerequisites

- Node.js 18.17 or newer.
- A modern web browser.

### Installation

Clone the repository:

```bash
git clone <repository-url>
cd dukaan-shield
```

No `npm install` is required.

### Start the application

```bash
npm start
```

Open:

```text
http://localhost:4173
```

The application includes a seeded demonstration journey that can run without an external API key.

### Run the tests

```bash
npm test
```

The project uses Node.js's built-in test runner.

### Run the API demonstration

With the server running:

```bash
bash scripts/flow.sh
```

This executes the merchant journey through HTTP requests using `curl` and `jq`.


## AI vision configuration

The vision module supports a common provider interface for structured asset and damage extraction.

The default configuration uses seeded demonstration data. A live provider can be configured through environment variables.

Example:

```bash
# Groq
VISION_PROVIDER=groq \
VISION_API_KEY=your_api_key \
VISION_FACE_CHECK=acknowledged \
npm start
```

OpenAI-compatible provider example:

```bash
VISION_PROVIDER=openai \
VISION_API_KEY=your_api_key \
VISION_MODEL=gpt-4o-mini \
VISION_FACE_CHECK=acknowledged \
npm start
```

Additional configuration is available through `.env.example`.

The vision interface uses structured JSON output and separates information extraction from financial calculations.

## Testing and validation

The project includes **162 automated checks**, covering:

- Asset register generation and valuation.
- Register hashing and consistency.
- Premium calculation and rating traces.
- Claim reconciliation and settlement arithmetic.
- Depreciation, salvage and average clause.
- Policy excess and coverage rules.
- Audit-chain integrity.
- Consent and withdrawal workflows.
- Vision provider behaviour and structured output.
- HTTP endpoints and input validation.
- Session state transitions and approval integrity.

Run the complete suite using:

```bash
npm test
```

## Distribution and business model

Dukaan Shield proposes an embedded insurance distribution approach through Paytm's merchant ecosystem.

### Proposed distribution

Explore integration with Paytm Insurance Broking and an insurer's existing filed shop-insurance product.

### Merchant acquisition

Introduce shop protection through existing merchant touchpoints, reducing the need for a completely separate customer acquisition journey.

### Revenue opportunity

Explore commission-based insurance distribution, subject to approved partner arrangements and applicable regulatory requirements.

### Long-term opportunity

The platform can evolve into a broader merchant protection layer, with opportunities to support additional business categories and insurance products as the ecosystem grows.

## Future roadmap

| Phase | Focus |
|---|---|
| Phase 1 | Refine asset extraction and merchant-confirmed inventory. |
| Phase 2 | Validate the workflow with real merchants and improve valuation accuracy. |
| Phase 3 | Explore insurer and broker integrations for approved product distribution. |
| Phase 4 | Develop scalable merchant onboarding and claim-documentation workflows. |
| Phase 5 | Expand into additional merchant segments and protection products. |

## Project vision

**Every small shop has something worth protecting.**

Dukaan Shield aims to make that protection easier to understand, access and maintain.

By connecting asset documentation, insurance discovery and claim-support workflows, the platform creates an opportunity to bring financial protection closer to the merchants who need it.

**Dukaan Shield - Protecting the business behind every payment.**
