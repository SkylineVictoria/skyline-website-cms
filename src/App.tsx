import { lazy, Suspense, useEffect } from "react";
import { RouterProvider } from "react-router-dom";
import { appRouter } from "./router";
import { I18nextProvider } from "react-i18next";
import i18n from "./i18n";
import SessionWatch from "@/components/account/SessionWatch";
import ViewAsBanner from "@/components/base/ViewAsBanner";
import { inDesktopApp } from "@/lib/desktopApp";
import { watchForUpdates } from "@/lib/appUpdate";

// SKYLINE-DESKTOP (owner 2026-12-24): only inside the Skyline desktop app.
const DesktopAgentBridge = lazy(() => import("@/components/attendance/DesktopAgentBridge"));


function App() {
  // Retire the pre-React loader (index.html #boot) once the app has mounted, with a short fade.
  useEffect(() => {
    const boot = document.getElementById("boot");
    if (!boot) return undefined;
    boot.classList.add("boot-hide");
    const timer = window.setTimeout(() => boot.remove(), 350);
    return () => window.clearTimeout(timer);
  }, []);

  // APP-UPDATE: a newer release loads on the next page change.
  useEffect(() => watchForUpdates((listener) => appRouter.subscribe(listener)), []);

  return (
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={appRouter} />
      <ViewAsBanner />
      <SessionWatch />
      {inDesktopApp() ? <Suspense fallback={null}><DesktopAgentBridge /></Suspense> : null}
    </I18nextProvider>
  );
}

export default App;
