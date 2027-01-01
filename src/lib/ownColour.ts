import { rtoColour } from "../../supabase/functions/_shared/per-rto";
import { isHexColour, relativeLuminance } from "./colour";

/** The colour on what leaves the building (cards, posters, share pictures, staff IDs, enquiry pages): each organisation's own from its Website Settings,
 *  dark grey until it has chosen one, and the first organisation's orange only for itself. `ink` is readable on it. */
export function ownColour(): { bg: string; ink: string; light: boolean; onWhite: string } {
  const own = rtoColour();
  if (own === undefined) return { bg: "#F58220", ink: "#23282D", light: true, onWhite: "#A8440A" };
  const bg = isHexColour(own) && relativeLuminance(own) < 0.8 ? own : "#3A3D41", light = relativeLuminance(bg) > 0.2;
  return { bg, ink: light ? "#23282D" : "#FFFFFF", light, onWhite: light ? "#23282D" : bg };
}
