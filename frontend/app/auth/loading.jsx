import AuthShell from "@/components/auth/AuthShell";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import { LoadingState } from "@/components/ui/loading-state";

/**
 * Suspense fallback for everything under `/auth`.
 *
 * The frame is rendered here rather than after resolution, so navigating to a
 * slow auth page shows the website navbar and the content column the page will
 * settle into, instead of a bare spinner on an empty canvas (Turn 314).
 *
 * No session is read: this fallback must render immediately while the server
 * work completes, so the header shows its anonymous call to action.
 */
export default function AuthLoading() {
  return (
    <WebsiteLayout>
      <AuthShell>
        <LoadingState />
      </AuthShell>
    </WebsiteLayout>
  );
}
