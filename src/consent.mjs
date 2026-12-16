/**
 * The notice and the consent statement, versioned.
 *
 * The record is the compliance, not the checkbox: every consent row carries the
 * version of the notice that was on screen, the version of the statement that was
 * agreed to, a hash of both, the language and the time. Bump a version whenever the
 * wording changes, so an old consent can never be read as agreement to new wording.
 */

export const NOTICE_VERSION = 'notice-2026.12-v1';
export const CONSENT_VERSION = 'consent-2026.12-v1';

export const NOTICES = {
  en: {
    title: 'Before we photograph your shop',
    points: [
      'What we record: photos of your shelves, stock and equipment, the list of items with quantities and replacement values, your name, your language and the time.',
      'Why: to keep a record of what was in the shop before a loss, so cover can be priced from it and a claim can be checked against it.',
      'Who receives it: the insurer you are quoted with and its surveyor. Nobody else.',
      'How to withdraw: you can ask us to stop and to delete the record, and the policy is then closed.',
      'How long we keep it: while the policy is in force, and for as long as insurance record-keeping law requires.',
      'How to complain: use the data protection contact on this screen.',
    ],
  },
  hi: {
    title: 'दुकान की फोटो लेने से पहले',
    points: [
      'हम क्या दर्ज करते हैं: आपकी दुकान के रैक, स्टॉक और उपकरणों की तस्वीरें, सामान की सूची उसकी मात्रा और बदलने की कीमत के साथ, आपका नाम, आपकी भाषा और समय।',
      'क्यों: नुकसान से पहले दुकान में क्या था इसका रिकॉर्ड रखने के लिए, ताकि उससे बीमा की कीमत तय हो और दावा उसी से जांचा जाए।',
      'किसे मिलता है: जिस बीमा कंपनी से आपका कोटेशन है, उसे और उसके सर्वेयर को। किसी और को नहीं।',
      'कैसे वापस लें: आप कह सकते हैं कि रुक जाएं और रिकॉर्ड मिटा दिया जाए, और फिर पॉलिसी बंद हो जाती है।',
      'हम कितने समय तक रखते हैं: पॉलिसी चालू रहने तक, और जितने समय तक बीमा रिकॉर्ड कानून कहता है।',
      'शिकायत कैसे करें: इस स्क्रीन पर दिए डेटा सुरक्षा संपर्क का उपयोग करें।',
    ],
  },
  mr: {
    title: 'दुकानाचे फोटो घेण्यापूर्वी',
    points: [
      'आम्ही काय नोंदवतो: तुमच्या दुकानातील रॅक, साठा आणि उपकरणांचे फोटो, वस्तूंची यादी त्यांच्या संख्येसह आणि बदलण्याच्या किमतीसह, तुमचे नाव, तुमची भाषा आणि वेळ.',
      'का: नुकसानीपूर्वी दुकानात काय होते याची नोंद ठेवण्यासाठी, जेणेकरून त्यावरून विम्याची किंमत ठरवता येईल आणि दावा त्याच्याशी तपासता येईल.',
      'कोणाला मिळते: ज्या विमा कंपनीकडून तुम्हाला कोटेशन आहे तिला आणि तिच्या सर्व्हेअरला. दुसऱ्या कोणालाही नाही.',
      'कसे मागे घ्यावे: तुम्ही थांबवायला आणि नोंद पुसायला सांगू शकता, आणि मग पॉलिसी बंद होते.',
      'आम्ही किती काळ ठेवतो: पॉलिसी चालू असेपर्यंत, आणि विमा नोंदीचा कायदा जितके दिवस सांगतो तितके.',
      'तक्रार कशी करावी: या स्क्रीनवर दिलेल्या डेटा संरक्षण संपर्काचा वापर करा.',
    ],
  },
};

export const CONSENT_TEXTS = {
  en: {
    title: 'Consent to record your shop',
    body:
      'I agree that this shop\'s photos, stock details and values may be recorded as a pre-loss asset register for insurance. I understand: a claim will be checked against this register; I can correct any line before I confirm it; the photos and register are shared with the insurer and its surveyor; I can withdraw consent and close the policy at any time.',
  },
  hi: {
    title: 'दुकान की जानकारी दर्ज करने की सहमति',
    body:
      'मैं सहमत हूं कि इस दुकान की तस्वीरें, स्टॉक और कीमतें बीमा के लिए पहले से मौजूद संपत्ति रजिस्टर के रूप में दर्ज की जा सकती हैं। मैं समझता हूं: दावा इसी रजिस्टर से जांचा जाएगा; पुष्टि से पहले मैं कोई भी पंक्ति सुधार सकता हूं; तस्वीरें और रजिस्टर बीमा कंपनी और सर्वेयर के साथ साझा किए जाते हैं; मैं कभी भी सहमति वापस ले सकता हूं।',
  },
  mr: {
    title: 'दुकानाची माहिती नोंदवण्याची संमती',
    body:
      'मी सहमत आहे की या दुकानाचे फोटो, साठा आणि मूल्ये विम्यासाठी पूर्व-हानी मालमत्ता नोंद म्हणून नोंदवली जाऊ शकतात. मला समजते: दावा याच नोंदीशी तपासला जाईल; पुष्टी करण्यापूर्वी मी कोणतीही ओळ दुरुस्त करू शकतो; फोटो आणि नोंद विमा कंपनी व सर्व्हेयरसोबत सामायिक केली जाते; मी कधीही संमती मागे घेऊ शकतो.',
  },
};
