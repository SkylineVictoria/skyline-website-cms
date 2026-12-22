import type { CertificateShare } from "@/lib/certificateShare";

const LOOK: Record<CertificateShare["state"], [string, string]> = {
  active: ["Active", "bg-emerald-100 text-emerald-800"], expired: ["Expired", "bg-gray-200 text-gray-700"], stopped: ["Stopped", "bg-red-100 text-red-800"],
};
/** Whether a shared link still works (CERT-SHARE). */
export default function ShareStatePill({ state }: { state: CertificateShare["state"] }) {
  const [label, look] = LOOK[state];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${look}`}>{label}</span>;
}
