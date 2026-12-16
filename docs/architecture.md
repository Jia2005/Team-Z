# How to read this code

Five layers, each with one job. If you are reviewing, read them in this order; each one is small enough to hold in your head at once.

```
public/js  ->  server.mjs  ->  src/session.mjs  ->  src/{pricing,claim,pack}.mjs  ->  src/{register,util}.mjs
   UI            routes           the journey            the money                   the primitives
                                   |
                              src/vision.mjs  (the only model call)
```

## 1. The primitives: `src/util.mjs`

Integer paise, half-up rounding in one function, canonical JSON, SHA-256, Indian digit grouping. Every rupee in the project passes through `roundDiv`, and it throws rather than return a NaN, so a bad number fails loudly instead of becoming a wrong payout.

## 2. The register: `src/register.mjs`

`normaliseItem` turns one vision or owner item into the canonical line. `buildRegister` totals the sections and hashes the fields that decide money: the shop facts that drive loadings, and each line's label, category, quantity, unit, unit value and age. A confidence or an alias is deliberately outside the hash, because neither can move a rupee.

## 3. The money: `src/pricing.mjs`, `src/claim.mjs`, `src/pack.mjs`

`pricing.mjs` reads the register, the cover options and the rate table, and writes a `trace`: one numbered step per arithmetic decision, so the premium on screen can be re-derived by hand. It never reads the vision output.

`claim.mjs` is the one to read closely. Four steps, in order: match (token overlap against the register), cap (you cannot claim more than the register holds), value (gross, depreciation by band, salvage), indemnify (average clause per section, cap at the sum insured, then the excess). The register line decides the asset class, so a photo that calls a fixture "equipment" cannot move the money. Each line keeps its reasons as strings, which is why the approval screen can show a sentence against every rupee.

`pack.mjs` renders the settlement as the document a surveyor reads, and refuses to describe a claim as approved when the settlement has moved since.

## 4. The journey: `src/session.mjs`

Every rule about what may happen when lives here, not in the routes, so it can be tested without a server. The order is consent, walkthrough, register, confirm, quote, claim, reconcile, approve. Each function mutates the session, appends to the audit chain, and throws an `HttpError` with a message written for the person who caused it.

Two rules are worth knowing before you change anything: nothing may change the register or the settlement once a claim is approved, and a new walkthrough voids everything priced against the old register.

## 5. The edges: `server.mjs`, `src/http.mjs`, `src/vision.mjs`, `src/errors.mjs`

`server.mjs` is wiring only: a table of routes, persistence, the process lifecycle. `http.mjs` reads JSON bodies (with a size limit that answers 413 instead of dropping the socket) and serves `public/` without letting a path escape it. `errors.mjs` decides what a client is told: an `HttpError` carries its own message, anything else becomes a generic 500 with no internals.

`vision.mjs` is the only place a model is called. One interface, two providers, a JSON contract the mapper enforces, and a gate that refuses to send photos to a live provider until an operator confirms there are no people in them.

## The UI: `public/js`

Vanilla ES modules, no framework, no build step. `app.js` boots, renders and dispatches actions; `steps/*.js` render one screen each and never fetch; `api.js` is the only thing that talks to the server; `state.js` holds the six steps and the one mutable object.

## Two invariants worth a test

- Money is never floating point. If you find a `*` on a rupee value that is not inside `roundDiv`, that is a bug.
- The model never decides a number. It proposes a line and a confidence; code decides the section, the value, the depreciation, the payout and whether a line is paid at all.

## Adding a section to the product

Add it to `data/rate-table.json` and nothing else: `rate-table.mjs` validates the shape at startup, `pricing.mjs` prices it, and `claim.mjs` pays it if its `group` matches a register category. If it needs a new register category, add it to `CATEGORIES` and `GROUP_TO_SECTION` in `register.mjs` and to the depreciation bands.
