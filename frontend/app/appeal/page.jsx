import { ShieldAlert } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  fetchUser,
  getSuspensionAppealGrantStatus,
} from "@/actions/auth-queries";
import { SuspensionAppealLinkForm } from "@/components/auth/SuspensionAppealLinkForm";
import { LocaleSwitcher } from "@/components/layout/LocaleSwitcher";
import { DocumentPageShell } from "@/components/public/DocumentPageShell";
import { getPostLoginUrl } from "@/lib/auth/roles";
import { getTranslator } from "@/lib/i18n";
import { getFooterLabels, getHeaderLabels } from "@/lib/i18n/chrome";
import { readLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/**
 * `/appeal` — the terminal state for a suspended account.
 *
 * ## Two states, and only one of them names the suspension
 *
 * Without a valid grant the page is a **neutral** "Private access" notice: no
 * "Account Suspended", no account data, and nothing that reveals whether an
 * account exists at all. Only the grant issued by the e-mailed link unlocks the
 * instructions. That wording is a security property, not a style choice, and
 * `__tests__/lib/i18n.test.js` asserts it holds in every locale.
 *
 * ## Why the document body carries its own `lang`
 *
 * The site chrome around this page (navbar, footer) is still written in English,
 * so `<html lang>` stays `en`. The appeal document is translated, so **it** is
 * marked with the visitor's locale — announcing French text as English would make
 * a screen reader mispronounce it, which is the accessibility failure this
 * approach exists to avoid. `dir` follows the same rule, which is what lets the
 * Arabic catalogue render RTL without mirroring the still-LTR chrome.
 *
 * See `__tests__/lib/i18n.test.js` for the catalogue contract and
 * `docs/architecture/app-completion-and-redesign-roadmap.md` for the phased plan.
 */
export default async function AppealPage() {
  const cookieStore = await cookies();
  const grantToken = cookieStore.get("suspensionAppealGrant")?.value;
  const grant = await getSuspensionAppealGrantStatus(grantToken);
  const user = await fetchUser();

  if (user && user.isActive !== false && !grant.valid) {
    redirect(getPostLoginUrl(user));
  }

  const t = getTranslator(await readLocale());
  // The chrome around this document is translated too, so a French reader does not
  // get a French notice inside an English frame.
  const headerLabels = getHeaderLabels(t.locale);
  const footerLabels = getFooterLabels(t.locale);

  // The English wording of every string here is pinned by
  // `public-legal-pages.test.jsx` and `public-document-content-freeze.test.jsx`,
  // which assert against the `en` catalogue rather than against literals so the
  // freeze keeps its meaning now that the default locale is French.
  if (!grant.valid) {
    return (
      <DocumentPageShell
        eyebrow={t("appeal.privateEyebrow")}
        title={t("appeal.privateTitle")}
        lang={t.locale}
        dir={t.dir}
        headerLabels={headerLabels}
        footerLabels={footerLabels}
      >
        <p className="mb-8 max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          {t("appeal.privateBody")}
        </p>
        <SuspensionAppealLinkForm
          labels={{
            checking: t("appeal.checking"),
            invalidLink: t("appeal.invalidLink"),
            continueHint: t("appeal.continueHint"),
            checkLink: t("appeal.checkLink"),
            linkValid: t("appeal.linkValid"),
            openInstructions: t("appeal.openInstructions"),
            opening: t("appeal.opening"),
            retryLater: t("common.retryLater"),
          }}
        />
      </DocumentPageShell>
    );
  }

  return (
    <DocumentPageShell
      eyebrow={t("appeal.suspendEyebrow")}
      title={t("appeal.suspendTitle")}
      lang={t.locale}
      dir={t.dir}
      headerLabels={headerLabels}
      footerLabels={footerLabels}
    >
      <div className="flex max-w-[var(--topos-width-prose)] items-start gap-4 rounded-topos-3 border border-topos-line bg-topos-surface p-5 text-sm sm:p-6">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-topos-danger-soft text-topos-danger"
        >
          <ShieldAlert className="size-5" />
        </span>
        <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          {t("appeal.suspendBody")}
        </p>
      </div>

      <section className="mt-10">
        <h2 className="mb-3 font-topos-display text-lg font-semibold text-topos-ink">
          {t("appeal.howToAppeal")}
        </h2>
        <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          {t("appeal.appealInstructionsBefore")}{" "}
          <strong className="font-semibold text-topos-ink">
            {t("appeal.appealSubjectLine")}
          </strong>{" "}
          {t("appeal.appealInstructionsAfter")}
        </p>
        <p className="mt-3 max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          {t("appeal.appealResponseTime")}
        </p>
      </section>

      <Link
        href="/"
        className="mt-10 inline-flex min-h-11 items-center rounded-topos-2 text-sm text-topos-ink-muted underline decoration-topos-line-strong decoration-1 underline-offset-4 transition-colors hover:text-topos-ink hover:decoration-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
      >
        {t("common.backToHome")}
      </Link>

      {/* The translated page is the one place a reader can see the language took
          effect, so the switcher lives beside the way out rather than only in
          chrome that is still English. */}
      <div className="mt-8 border-t border-topos-line pt-6">
        <LocaleSwitcher current={t.locale} label={t("common.language")} />
      </div>
    </DocumentPageShell>
  );
}
