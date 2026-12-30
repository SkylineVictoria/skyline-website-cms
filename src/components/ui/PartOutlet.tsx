import { Outlet, useLocation } from "react-router-dom";
import { closedPart } from "@/lib/modules";

/** The screen of the address, or a plain message when its part of Skyline is switched off for this organisation. */
export default function PartOutlet() {
  const part = closedPart(useLocation().pathname);
  if (!part) return <Outlet />;
  return <div role="status" className="mx-auto my-16 max-w-lg rounded-card border border-background-200 bg-background-50 p-8 text-center">
    <i className="ri-lock-line text-3xl text-foreground-500" aria-hidden="true" />
    <h1 className="mt-3 text-lg font-semibold text-foreground-950">{part} is switched off</h1>
    <p className="mt-2 text-sm text-foreground-600">Your organisation does not use this part at the moment. Nothing was deleted.</p>
  </div>;
}
