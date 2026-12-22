/* global JsonWebKey */
/**
 * CERT-BADGE (owner 2026-12-22): a student's digital badge (Open Badges 3.0). The Edge Function certificate-sign signs it; the picture is
 * drawn here and the badge put inside it. checkBadge reads a badge someone was given and checks SLIT's signature on this device.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import { functionMessage } from "@/lib/certificateIssue";
import type { VerifyResult } from "@/lib/certificateShare";
import { functionUrl } from "@/lib/functionRegion";
import { badgeAddress, badgeOfPng, badgeSvg, bakePng, verifiedBadge } from "../../supabase/functions/_shared/open-badge";

const base = functionUrl("certificate-badge");
export const signingCertificateUrl = badgeAddress(base, "certificate");

/** The picture as PNG bytes (600 x 600). */
async function draw(svg: string): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image(); image.src = url; await image.decode();
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 600;
    canvas.getContext("2d")!.drawImage(image, 0, 0, 600, 600);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob) throw new Error("The badge picture could not be drawn.");
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

export async function makeBadge(completionId: string): Promise<Blob> {
  const { data, error } = await supabase.functions.invoke("certificate-sign", { body: { action: "badge", completionId } });
  if (error) throw new Error(await functionMessage(error, "Your badge could not be made now. Please try again."));
  const { badge, facts } = data as { badge: string; facts: { kind: "certificate" | "statement"; courseCode: string; courseName: string; rto: string | null } };
  return new Blob([bakePng(await draw(badgeSvg(facts.kind, facts.courseCode, facts.courseName, facts.rto)), badge) as unknown as ArrayBuffer], { type: "image/png" });
}

/** The document a genuine, unchanged SLIT badge belongs to, with its status today, else null. The picture stays on this device. */
export async function checkBadge(file: Blob): Promise<VerifyResult | null> {
  const badge = badgeOfPng(new Uint8Array(await file.arrayBuffer()));
  if (!badge) return null;
  const said = await verifiedBadge(badge, base, async (url) => {
    const answer = await fetch(url);
    // rule-policy: technical cert-badge 2026-12-22 owner (CERT-BADGE): file format, request check or display; no configurable value.
    if (answer.status === 404) return null;
    if (!answer.ok) throw new Error("unavailable");
    return await answer.json() as JsonWebKey;
  });
  if (!said) return null;
  const { data, error } = await supabase.rpc("certificate_verify", { p_code: said.code });
  if (error) throw new Error(error.message);
  const now = data as VerifyResult | null;
  return now && now.certificateNo === said.number && now.holder === said.holder ? now : null;
}
