/* The signature picture format of the signing page (/sign) and the CMS (2026-11-17): a 600 x 200 PNG, base64 without the data: prefix,
 * the one format the server accepts. Shared by the pad (SignaturePad.tsx) and the picture upload. */
export const SIGNATURE_W = 600, SIGNATURE_H = 200;
/** Any picture, scaled into a 600 x 200 PNG (base64 without the data: prefix): the one format the server accepts. */
export async function pictureToPng(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 5 * 1024 * 1024) throw new Error("Choose a PNG or JPEG picture of your signature, 5 MB or smaller.");
  const image = await createImageBitmap(file);
  const scale = Math.min(SIGNATURE_W / image.width, SIGNATURE_H / image.height, 1);
  const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png").split(",")[1];
}


/** SIGN-DRAW-OR-TYPE (owner 2026-12-18): the one signature script of the app, for typed signatures on screen and in pictures. */
export const SIGNATURE_FONT_FAMILY = "'Dancing Script', cursive";
export const SIGNATURE_FONT_CLASS = "font-['Dancing_Script',cursive]";
/** What a typed signature picture says under the name, so every PDF it is printed on records that it was typed. */
export const TYPED_SIGNATURE_NOTE = "Typed signature";

/**
 * A typed name as a signature picture: the name in the signature script, dark blue on transparent, fitted into the 600 x 200 PNG of a
 * drawn one, with "Typed signature" in small grey letters under it (the PDF shows how it was signed). Base64 without the data: prefix.
 */
export async function typedSignaturePng(name: string): Promise<string> {
  try { await document.fonts.load(`64px ${SIGNATURE_FONT_FAMILY}`); } catch { /* the cursive fallback is used */ }
  const canvas = document.createElement("canvas"); canvas.width = SIGNATURE_W; canvas.height = SIGNATURE_H;
  const ctx = canvas.getContext("2d")!;
  let size = 84;
  ctx.font = `${size}px ${SIGNATURE_FONT_FAMILY}`;
  while (size > 28 && ctx.measureText(name).width > SIGNATURE_W - 40) { size -= 4; ctx.font = `${size}px ${SIGNATURE_FONT_FAMILY}`; }
  ctx.fillStyle = "#0d1a4d"; ctx.textBaseline = "middle"; ctx.textAlign = "center";
  ctx.fillText(name, SIGNATURE_W / 2, 92);
  ctx.font = "18px Inter, Arial, sans-serif"; ctx.fillStyle = "#6b7280";
  ctx.fillText(TYPED_SIGNATURE_NOTE, SIGNATURE_W / 2, 176);
  return canvas.toDataURL("image/png").split(",")[1];
}
