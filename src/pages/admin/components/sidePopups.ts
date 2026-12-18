import { createContext, useContext, type ReactNode } from "react";

/** COURSE-SETUP-ORDER (owner 2026-12-18): a wizard's step bar ("Step 3 of 6 — …"), shown at the top of the outermost drawer it is given to. */
export const WizardBarContext = createContext<ReactNode>(null);

/** Inside a SidePopups block (ui.tsx) every Modal slides in from the right instead of the centre. */
export const ModalSideContext = createContext(false);
/** True inside a SidePopups block (a screen shown in a side popup hides its own page title there). */
export const useSidePopups = () => useContext(ModalSideContext);
