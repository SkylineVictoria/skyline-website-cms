import DigitalIdScreen from "@/components/digitalId/DigitalIdScreen";

/** DIGITAL-ID (owner 2026-12-23): a staff member's or trainer's photo ID with its live QR. */
export default function StaffDigitalIdPage() {
  return <div className="p-3 sm:p-6"><DigitalIdScreen kind="staff" /></div>;
}
