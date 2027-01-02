// rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): fixed fictional scene presets; no personal data or user text goes to the provider.
export const SCENES = {
  workshop: 'An unoccupied vocational automotive workshop with neatly arranged tools',
  study: 'An unoccupied contemporary study setting with notebooks and a laptop',
  tools: 'A clean arrangement of generic vocational training tools on a workbench',
  graduation: 'A graduation cap and diploma ribbon on a clean desk, no readable text',
  abstract: 'An elegant abstract composition of blue and warm orange shapes',
} as const;
export type Scene = keyof typeof SCENES;
export function isScene(value: unknown): value is Scene {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SCENES, value);
}
export async function generateVisual(scene: Scene, key: string, model: string, request: typeof fetch = fetch): Promise<string> {
  const response = await request('https://api.openai.com/v1/images/generations', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): fixed provider transport limits.
    signal: AbortSignal.timeout(90000),
    body: JSON.stringify({ model, prompt: SCENES[scene] + '. Editorial advertising background, photorealistic when appropriate. Fictional generic setting, no people, no actual campus, logos, letters, or visible words. Leave negative space for overlay.', size: '1024x1024', n: 1, quality: 'medium', output_format: 'jpeg' }),
  });
  if (!response.ok) { await response.body?.cancel(); throw Error('Image provider unavailable'); }
  const result = await response.json() as { data?: { b64_json?: string }[] };
  const image = result.data?.[0]?.b64_json;
  // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): restrict response bytes and type.
  if (!image || image.length > 10_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image) || !atob(image.slice(0, 4)).startsWith('\xff\xd8\xff')) throw Error('Invalid image response');
  return image;
}
