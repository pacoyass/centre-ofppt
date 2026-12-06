/**
 * The Arabic catalogue.
 *
 * Arabic is the RTL locale, so it is the one that will exercise layout mirroring
 * in a later phase; keeping its keys in step now means that phase starts from a
 * complete catalogue instead of a translation sprint.
 *
 * Same key set as `en.js` — the parity test enforces it.
 */
export const ar = {
  common: {
    appName: "TOPOS",
    backToHome: "العودة إلى الصفحة الرئيسية",
    loading: "جارٍ التحميل…",
    retryLater: "يرجى المحاولة مرة أخرى لاحقاً.",
    language: "اللغة",
  },
  chrome: {
    skipToContent: "تخطَّ إلى المحتوى",
    primaryNav: "التنقل الرئيسي",
    legalNav: "الشؤون القانونية والتدقيق",
    navPlatform: "المنصة",
    navWho: "لمن",
    navHow: "كيف تعمل",
    navSecurity: "الأمان",
    legalPrivacy: "الخصوصية",
    legalTerms: "الشروط",
    legalSecurityAudit: "التدقيق الأمني",
    openWorkspace: "افتح مساحة العمل",
    studentSpace: "مساحة الطالب",
    teacherSpace: "مساحة الأستاذ",
    openMenu: "افتح القائمة",
    closeMenu: "أغلق القائمة",
    footerTagline:
      "مساحة أكاديمية لتعليم شبكات الحاسوب: الأقسام والتقييمات والنتائج المنشورة والاعتراضات — مع سجل من فعل ماذا.",
    footerSectionsTitle: "الأقسام",
    footerSignInTitle: "تسجيل الدخول",
    footerDocumentsTitle: "الوثائق",
    footerWhatItDoes: "ماذا يفعل",
    footerPrivacyPolicy: "سياسة الخصوصية",
    footerTermsOfService: "شروط الاستخدام",
    footerMeta: "TOPOS · مساحة أكاديمية · 2026",
    footerTech: "PASETO v4 · WebAuthn · تصحيح من جهة الخادم",
  },
  appeal: {
    privateEyebrow: "صفحة خاصة",
    privateTitle: "وصول خاص",
    privateBody: "هذه الصفحة متاحة فقط عبر رابط خاص صالح.",
    invalidLink:
      "هذا الرابط الخاص غير صالح أو منتهي الصلاحية. اطلب رابطاً جديداً من مسؤول الحساب.",
    continueHint:
      "تابع فقط إذا كنت قد فتحت هذه الصفحة من الرسالة المرسلة إلى بريدك الإلكتروني.",
    checkLink: "التحقق من الرابط الخاص",
    checking: "جارٍ التحقق…",
    linkValid:
      "الرابط الخاص صالح. أكّد لفتح إرشادات الاعتراض. يمكن استخدام هذا الرابط مرة واحدة فقط.",
    openInstructions: "فتح إرشادات الاعتراض",
    opening: "جارٍ الفتح…",
    suspendEyebrow: "الحساب",
    suspendTitle: "الحساب موقوف",
    suspendBody:
      "تم إيقاف حسابك. إذا كنت تعتقد أن هذا خطأ، يرجى التواصل مع فريق الدعم للاعتراض على هذا القرار.",
    howToAppeal: "كيفية الاعتراض",
    appealInstructionsBefore: "تواصل مع مسؤول المنصة بموضوع",
    appealSubjectLine: "« اعتراض على الحساب »",
    appealInstructionsAfter:
      "مرفقاً بعنوان البريد الإلكتروني لحسابك وسبب اعتقادك أن الإيقاف كان خاطئاً.",
    appealResponseTime: "عادةً ما يستجيب فريقنا خلال 24 إلى 48 ساعة.",
  },
};
