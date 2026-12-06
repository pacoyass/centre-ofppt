import { ShieldAlert } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  fetchUser,
  getSuspensionAppealGrantStatus,
} from "@/actions/auth-queries";
import { SuspensionAppealLinkForm } from "@/components/auth/SuspensionAppealLinkForm";
import { DocumentPageShell } from "@/components/public/DocumentPageShell";
import { getPostLoginUrl } from "@/lib/auth/roles";

export const dynamic = "force-dynamic";

export default async function AppealPage() {
  const cookieStore = await cookies();
  const grantToken = cookieStore.get("suspensionAppealGrant")?.value;
  const grant = await getSuspensionAppealGrantStatus(grantToken);
  const user = await fetchUser();

  if (user && user.isActive !== false && !grant.valid) {
    redirect(getPostLoginUrl(user));
  }

  if (!grant.valid) {
    return (
      <DocumentPageShell eyebrow="Private page" title="Private access">
        <p className="mb-8 max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          This page is available only through a valid private link.
        </p>
        <SuspensionAppealLinkForm />
      </DocumentPageShell>
    );
  }

  return (
    <DocumentPageShell eyebrow="Account" title="Account Suspended">
      <div className="flex max-w-[var(--topos-width-prose)] items-start gap-4 rounded-topos-3 border border-topos-line bg-topos-surface p-5 text-sm sm:p-6">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-topos-danger-soft text-topos-danger"
        >
          <ShieldAlert className="size-5" />
        </span>
        <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          Your account has been suspended. If you believe this was a mistake,
          please contact our support team to appeal this decision.
        </p>
      </div>

      <section className="mt-10">
        <h2 className="mb-3 font-topos-display text-lg font-semibold text-topos-ink">
          How to Appeal
        </h2>
        <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          Contact the platform administrator with the subject line{" "}
          <strong className="font-semibold text-topos-ink">
            "Account Appeal"
          </strong>{" "}
          and include your account email address and the reason you believe the
          suspension was in error.
        </p>
        <p className="mt-3 max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          Our team typically responds within 24–48 hours.
        </p>
      </section>

      <Link
        href="/"
        className="mt-10 inline-flex min-h-11 items-center rounded-topos-2 text-sm text-topos-ink-muted underline decoration-topos-line-strong decoration-1 underline-offset-4 transition-colors hover:text-topos-ink hover:decoration-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
      >
        Back to home
      </Link>
    </DocumentPageShell>
  );
}
