import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

/** The student's photo from aXcelerate (AXCELERATE-STUDENT-EXTRAS), from the private bucket through a short-lived link; nothing when none. */
export default function StudentPhoto({ studentId, name }: { studentId: string; name: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let live = true;
    setUrl("");
    void supabase.from("student_external_profiles").select("photo_path").eq("student_id", studentId).maybeSingle().then(async ({ data }) => {
      const path = (data as { photo_path?: string | null } | null)?.photo_path;
      if (!path) return;
      const { data: signed } = await supabase.storage.from("axcelerate-documents").createSignedUrl(path, 600);
      if (live && signed?.signedUrl) setUrl(signed.signedUrl);
    });
    return () => { live = false; };
  }, [studentId]);
  if (!url) return null;
  return <img src={url} alt={`Photo of ${name}`} data-testid="student-photo"
    className="mr-3 inline-block h-14 w-14 rounded-full border border-background-300 object-cover align-middle shadow-sm" />;
}
