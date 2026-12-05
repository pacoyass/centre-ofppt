"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function RootError({ error, reset }) {
  return <ErrorState error={error} reset={reset} />;
}
