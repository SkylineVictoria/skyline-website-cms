// A person's ID photo in a circle, or their initials. The photo's link is private and short-lived.
import { useEffect, useState } from "react";
import { idPhotoUrl } from "@/lib/digitalId";
import { initials } from "@/lib/people";

export default function PersonFace({ name, photo, size = "h-9 w-9" }: { name: string; photo: string | null; size?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (photo) void idPhotoUrl({ type: "storage", bucket: "id-photos", path: photo }).then((u) => { if (live) setUrl(u); }, () => undefined);
    return () => { live = false; };
  }, [photo]);
  return url ? <img src={url} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
    : <span className={`flex ${size} shrink-0 items-center justify-center rounded-full bg-background-200 text-xs font-semibold text-foreground-700`} aria-hidden="true">{initials(name)}</span>;
}
