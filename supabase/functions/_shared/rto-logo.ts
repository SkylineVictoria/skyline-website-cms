/** The organisation's logo from Website Settings (its own storage, a picture kept in the setting, or an https picture), at most 2 MB; null when it cannot be read. */
const ASSET = /\/storage\/v1\/object\/public\/(template-assets|cms-media)\/([^?#]+)/;
// deno-lint-ignore no-explicit-any
export async function logoBytes(admin: any, logo: string | null | undefined): Promise<Uint8Array | null> {
  if (!logo) return null;
  try {
    const m = ASSET.exec(logo);
    if (m) { const { data } = await admin.storage.from(m[1]).download(decodeURIComponent(m[2])); return data ? new Uint8Array(await data.arrayBuffer()) : null; }
    const kept = /^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/=]+)$/.exec(logo);
    if (kept) return Uint8Array.from(atob(kept[1]), (c) => c.charCodeAt(0));
    if (!/^https:\/\//.test(logo)) return null;
    const r = await fetch(logo, { signal: AbortSignal.timeout(8000) });
    const b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    return b && b.length <= 2 * 1024 * 1024 ? b : null;
  } catch { return null; }
}
