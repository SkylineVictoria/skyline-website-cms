// STUDENT-BOARD (owner 2026-12-23): checks an ad photo and takes out its hidden details (location, camera, comments) before it is kept.
// Pure functions, no Deno or network: used by the board-photo function and by the offline tests.

export type PhotoKind = "jpg" | "png" | "webp";
// rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): a photo is a JPEG, PNG or WebP of 5 MB at most; no configurable value.
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES: Record<PhotoKind, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** The real type from the file's first bytes (never from its name or what the browser says). */
export function photoKind(b: Uint8Array): PhotoKind | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "png";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** JPEG: drops EXIF / XMP (APP1), Photoshop / IPTC (APP13), comments and other APP blocks; keeps JFIF, Adobe colour and the ICC profile. */
function cleanJpeg(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.slice(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw new Error("bad");
    const marker = b[i + 1];
    if (marker === 0xd9) { parts.push(b.slice(i, i + 2)); return concat(parts); }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { parts.push(b.slice(i, i + 2)); i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) throw new Error("bad");
    const seg = b.slice(i, i + 2 + len);
    if (marker === 0xda) { parts.push(b.slice(i)); return concat(parts); } // start of the picture data: the rest is kept as it is
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !isApp && marker !== 0xfe ? true
      : marker === 0xe0 || marker === 0xee || (marker === 0xe2 && String.fromCharCode(...seg.slice(4, 15)) === "ICC_PROFILE");
    if (keep) parts.push(seg);
    i += 2 + len;
  }
  throw new Error("bad");
}

/** PNG: drops text, EXIF and time chunks. */
function cleanPng(b: Uint8Array): Uint8Array {
  const drop = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
  const parts: Uint8Array[] = [b.slice(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    const type = String.fromCharCode(...b.slice(i + 4, i + 8));
    if (i + 12 + len > b.length) throw new Error("bad");
    if (!drop.has(type)) parts.push(b.slice(i, i + 12 + len));
    i += 12 + len;
    if (type === "IEND") return concat(parts);
  }
  throw new Error("bad");
}

/** WebP: drops the EXIF and XMP chunks and clears their flags. */
function cleanWebp(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = String.fromCharCode(...b.slice(i, i + 4));
    const len = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0;
    const size = 8 + len + (len % 2);
    if (i + 8 + len > b.length) throw new Error("bad");
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = b.slice(i, Math.min(i + size, b.length));
      if (type === "VP8X") chunk[8] &= ~0x0c;
      parts.push(chunk);
    }
    i += size;
  }
  const body = concat(parts);
  const head = new Uint8Array(12);
  head.set(b.slice(0, 4), 0); head.set(b.slice(8, 12), 8);
  const total = body.length + 4;
  head[4] = total & 0xff; head[5] = (total >> 8) & 0xff; head[6] = (total >> 16) & 0xff; head[7] = (total >> 24) & 0xff;
  return concat([head, body]);
}

/** Checks the photo and answers it without hidden details, or a reason it is refused. */
export function cleanPhoto(b: Uint8Array): { ok: true; kind: PhotoKind; bytes: Uint8Array } | { ok: false; error: string } {
  if (!b.length) return { ok: false, error: "Add a photo." };
  if (b.length > PHOTO_MAX_BYTES) return { ok: false, error: "The photo is too big. Use one under 5 MB." };
  const kind = photoKind(b);
  if (!kind) return { ok: false, error: "Use a JPEG, PNG or WebP photo." };
  try {
    const bytes = kind === "jpg" ? cleanJpeg(b) : kind === "png" ? cleanPng(b) : cleanWebp(b);
    return { ok: true, kind, bytes };
  } catch {
    return { ok: false, error: "This photo could not be read. Try another one." };
  }
}
