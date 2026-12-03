import { useEffect } from "react";
import { useRouteError } from "react-router-dom";
import { FRIENDLY_ERROR, logTechnicalError } from "@/lib/dbErrors";

/**
 * FRIENDLY-ERRORS (2026-12-03): a page that fails while loading or drawing shows this instead of React Router's default screen
 * (which prints the error and its stack). The technical error goes to the console.
 */
export default function RouteErrorFallback() {
  const error = useRouteError();
  useEffect(() => { logTechnicalError("page error", error); }, [error]);
  return (
    <main role="alert" className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
      <i className="ri-error-warning-line text-4xl text-foreground-500" aria-hidden="true" />
      <p className="text-base text-foreground-800">{FRIENDLY_ERROR}</p>
      <button type="button" onClick={() => window.location.reload()}
        className="rounded-md bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
        Refresh
      </button>
    </main>
  );
}
