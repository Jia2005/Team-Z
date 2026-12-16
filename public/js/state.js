/** The six steps, the consent copy for the three languages, and the one mutable UI state. */

export const STEPS = [
  { id: 'consent', label: 'Consent' },
  { id: 'walkthrough', label: 'Walkthrough' },
  { id: 'register', label: 'Register' },
  { id: 'cover', label: 'Cover & price' },
  { id: 'claim', label: 'Claim' },
  { id: 'approval', label: 'Approval' },
];

export const TEXTS = {
  en: {
    record: 'Record consent',
    name: 'Your name',
    agree: 'I give this consent',
    walk: 'Read the photos',
    consentNote: 'Nothing is captured before this. The name, language, exact wording and a hash of the text go into the audit trail.',
  },
  hi: {
    record: 'सहमति दर्ज करें',
    name: 'आपका नाम',
    agree: 'मैं यह सहमति देता हूं',
    walk: 'तस्वीरें पढ़ें',
    consentNote: 'इससे पहले कुछ भी दर्ज नहीं होता। नाम, भाषा, शब्द और टेक्स्ट का हैश ऑडिट ट्रेल में जाते हैं।',
  },
  mr: {
    record: 'संमती नोंदवा',
    name: 'तुमचे नाव',
    agree: 'मी ही संमती देतो',
    walk: 'फोटो वाचा',
    consentNote: 'यापूर्वी काहीही नोंदवले जात नाही. नाव, भाषा, शब्द आणि मजकुराचा हॅश ऑडिट ट्रेलमध्ये जातो.',
  },
};

export const state = {
  session: null,
  consentTexts: null,
  notices: null,
  noticeVersion: null,
  grievanceContact: null,
  step: 0,
  lang: 'en',
  busy: null,
  error: null,
  uploads: { walk: [], claim: [] },
  packText: null,
  auditCheck: null,
  showTrace: false,
};

/** How far the session has actually got. A step beyond this is not reachable. */
export function deriveStep(session) {
  if (session.approval) return 5;
  if (session.claim && session.claim.reconciliation) return 5;
  if (session.claim) return 4;
  if (session.quote) return 4;
  if (session.register && session.register.lockedAt) return 3;
  if (session.register) return 2;
  if (session.consent) return 1;
  return 0;
}
