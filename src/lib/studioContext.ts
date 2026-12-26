// STUDIO-RELATIONS (owner 2026-12-26): what the Studio screens share while open: the Default Registry and, for the item being edited,
// its department and document type (they pick which default applies).
import { createContext, useContext } from "react";
import type { StudioDefault } from "@/lib/studioApi";

export interface StudioShared { defaults: StudioDefault[]; department: string; docType: string }
export const StudioSharedContext = createContext<StudioShared>({ defaults: [], department: "", docType: "" });
export const useStudioShared = () => useContext(StudioSharedContext);
