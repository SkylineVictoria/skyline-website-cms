import { SCENES, type Scene } from './visual.ts';
// rule-policy: technical social 2027-01-02 owner (SOCIAL-MOTION): fixed fictional scenes, bounded transport and original no-audio footage.
export async function generateMotion(scene: Scene, key: string, model: string, request: typeof fetch = fetch): Promise<string> {
  const response = await request('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(110000),
    body: JSON.stringify({ model, input: SCENES[scene] + '. Original fictional advertising B-roll, slow smooth camera motion, no people, no actual campus, no logos or writing. Silent: no audio, speech or music.', response_format: { type: 'video', aspect_ratio: '9:16', duration: '3s', resolution: '720p' } }),
  });
  if (!response.ok) { await response.body?.cancel(); throw Error('Video provider unavailable'); }
  const data = await response.json() as { output_video?: { data?: string; mime_type?: string }; steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string }[] }[] };
  const video = data.output_video ?? data.steps?.filter(s => s.type === 'model_output').flatMap(s => s.content ?? []).find(c => c.type === 'video');
  const bytes = video?.data;
  // rule-policy: technical social 2027-01-02 owner (SOCIAL-MOTION): bounded base64 MP4 transport only, no arbitrary provider URL accepted.
  if (!bytes || bytes.length > 18_000_000 || video?.mime_type && video.mime_type !== 'video/mp4' || !/^[A-Za-z0-9+/]+={0,2}$/.test(bytes) || atob(bytes.slice(0, 12)).slice(4, 8) !== 'ftyp') throw Error('Invalid video response');
  return bytes;
}
