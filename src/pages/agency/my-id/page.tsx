import DigitalIdScreen from "@/components/digitalId/DigitalIdScreen";

/** DIGITAL-ID (owner 2026-12-23): the student's photo ID with its live QR. */
export default function MyIdPage() {
  return <div className="p-3 sm:p-6"><DigitalIdScreen kind="student" /></div>;
}
