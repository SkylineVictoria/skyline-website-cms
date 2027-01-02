import { useState } from "react";
import { invoke } from "./api";
import { Btn } from "./kit";
import { putFile, videoSize } from "./model";

// rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): fixed fictional backgrounds, no personal data or free text sent.
const scenes = [["workshop", "Workshop"], ["study", "Study space"], ["tools", "Training tools"], ["graduation", "Graduation"], ["abstract", "Abstract"]];
export default function Visual({ disabled, onImage, onVideo, run }: { disabled: boolean; onImage: (path: string) => void; onVideo?: (path: string) => void; run: (job: () => Promise<void>) => void }) {
  const [scene, setScene] = useState("workshop");
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    <label className="text-sm">AI background <select className="rounded-lg border p-2" value={scene} disabled={disabled} onChange={(e) => setScene(e.target.value)}>{scenes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    <Btn kind="quiet" disabled={disabled} onClick={() => run(async () => {
      const result = await invoke<{ image: string }>("social-maker", { action: "visual", scene });
      const file = new File([Uint8Array.from(atob(result.image), (c) => c.charCodeAt(0))], "ai-background.jpg", { type: "image/jpeg" });
      onImage(await putFile(file, "media"));
    })}>Generate background</Btn>
    {onVideo ? <Btn kind="quiet" disabled={disabled} onClick={() => run(async () => {
      const result = await invoke<{ video: string }>("social-maker", { action: "motion", scene });
      const file = new File([Uint8Array.from(atob(result.video), c => c.charCodeAt(0))], "ai-clip.mp4", { type: "video/mp4" });
      await videoSize(file);
      onVideo(await putFile(file, "media"));
    })}>Generate motion clip</Btn> : null}
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): explain the server-enforced budget and review. */}
    <p className="m-0 w-full text-xs text-[#55595E]">Uses one image request or video request from the respective admin-approved budget. Review the fictional image and describe it before publishing.</p>
  </div>;
}
