import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import AdminSidebar from "@/components/admin/AdminSidebar";

/**
 * Shared chrome for every /admin/* page. Replaces the rainbow button
 * row that used to live on the dashboard with a persistent left
 * sidebar (horizontal strip on mobile). Each page keeps its own
 * title + inner container; the layout is a pure shell.
 *
 * Auth gate here is a belt — individual pages still check their own
 * role, so a layout-level mistake can't silently expose anything.
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user || (session.user as { role?: string }).role !== "ADMIN") {
    redirect("/");
  }

  return (
    <div className="flex flex-col md:flex-row">
      <AdminSidebar />
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}
