/**
 * The French catalogue — the default locale.
 *
 * Same key set as `en.js`; a parity test fails the build if the two drift, so a
 * new string cannot be added to English and silently ship untranslated.
 *
 * Wording follows the existing French used in this product (the date formatters
 * already render `fr-MA`), and keeps the appeal text neutral: the private state
 * must not hint that an account exists.
 */
export const fr = {
  common: {
    appName: "TOPOS",
    backToHome: "Retour à l'accueil",
    loading: "Chargement…",
    retryLater: "Veuillez réessayer plus tard.",
    language: "Langue",
  },
  chrome: {
    skipToContent: "Aller au contenu",
    primaryNav: "Navigation principale",
    legalNav: "Mentions légales et audit",
    navPlatform: "Plateforme",
    navWho: "Pour qui",
    navHow: "Fonctionnement",
    navSecurity: "Sécurité",
    legalPrivacy: "Confidentialité",
    legalTerms: "Conditions",
    legalSecurityAudit: "Audit de sécurité",
    openWorkspace: "Ouvrir l'espace",
    studentSpace: "Espace étudiant",
    teacherSpace: "Espace enseignant",
    openMenu: "Ouvrir le menu",
    closeMenu: "Fermer le menu",
    footerTagline:
      "Un espace académique pour l'enseignement des réseaux informatiques : classes, évaluations, résultats publiés et recours — avec la trace de qui a fait quoi.",
    footerSectionsTitle: "Sections",
    footerSignInTitle: "Connexion",
    footerDocumentsTitle: "Documents",
    footerWhatItDoes: "Ce qu'il fait",
    footerPrivacyPolicy: "Politique de confidentialité",
    footerTermsOfService: "Conditions d'utilisation",
    footerMeta: "TOPOS · espace académique · 2026",
    footerTech: "PASETO v4 · WebAuthn · notation côté serveur",
  },
  appeal: {
    privateEyebrow: "Page privée",
    privateTitle: "Accès privé",
    privateBody: "Cette page n'est accessible que par un lien privé valide.",
    invalidLink:
      "Ce lien privé est invalide ou a expiré. Demandez un nouveau lien à l'administrateur du compte.",
    continueHint:
      "Continuez uniquement si vous avez ouvert cette page depuis le message envoyé à votre adresse e-mail.",
    checkLink: "Vérifier le lien privé",
    checking: "Vérification…",
    linkValid:
      "Le lien privé est valide. Confirmez pour ouvrir les instructions de recours. Ce lien ne peut être utilisé qu'une seule fois.",
    openInstructions: "Ouvrir les instructions de recours",
    opening: "Ouverture…",
    suspendEyebrow: "Compte",
    suspendTitle: "Compte suspendu",
    suspendBody:
      "Votre compte a été suspendu. Si vous pensez qu'il s'agit d'une erreur, veuillez contacter notre équipe d'assistance pour faire appel de cette décision.",
    howToAppeal: "Comment faire appel",
    appealInstructionsBefore:
      "Contactez l'administrateur de la plateforme avec l'objet",
    appealSubjectLine: "« Recours de compte »",
    appealInstructionsAfter:
      "et indiquez l'adresse e-mail de votre compte ainsi que la raison pour laquelle vous estimez que la suspension était erronée.",
    appealResponseTime: "Notre équipe répond généralement sous 24 à 48 heures.",
  },
};
