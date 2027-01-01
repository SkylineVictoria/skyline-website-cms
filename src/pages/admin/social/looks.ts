// SOCIAL: the colours a post can have; another organisation's own colour takes the place of SLIT's orange.
import { otherRto } from "@/lib/rto";
import { ownColour } from "@/lib/ownColour";

export const LOOKS = { orange: { label: otherRto() ? "Our colour" : "Orange", bg: ownColour().bg, ink: ownColour().ink }, charcoal: { label: "Charcoal", bg: "#23282D", ink: "#FFFFFF" }, white: { label: "White", bg: "#FFFFFF", ink: "#23282D" }, teal: { label: "Teal", bg: "#0F766E", ink: "#FFFFFF" } };
