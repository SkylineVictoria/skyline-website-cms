import PasswordSection from "@/components/account/PasswordSection";
import { PageHeader } from "@/pages/admin/components/ui";
import { useAuth } from "@/pages/admin/lib/authContext";

/** CHANGE-PASSWORD (owner 2026-12-24): an Admin's or Editor's own account, opened from the menu under their name. */
export default function MyAccountPage() {
  const { user } = useAuth();
  return <div className="max-w-3xl">
    <PageHeader title="My account" description={user ? `${user.name} · ${user.role}` : undefined} />
    <PasswordSection />
  </div>;
}
