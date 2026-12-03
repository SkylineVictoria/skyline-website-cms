import { createContext, useContext } from "react";

/** Inside a SidePopups block (ui.tsx) every Modal slides in from the right instead of the centre. */
export const ModalSideContext = createContext(false);
/** True inside a SidePopups block (a screen shown in a side popup hides its own page title there). */
export const useSidePopups = () => useContext(ModalSideContext);
