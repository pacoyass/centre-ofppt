"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SuperAdminError({ error, reset }) {
  return <ErrorState error={error} reset={reset} />;
}
