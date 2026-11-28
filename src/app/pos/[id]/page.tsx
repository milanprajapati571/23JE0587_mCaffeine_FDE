import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { PODetailClient } from "@/components/PODetailClient";

export const dynamic = "force-dynamic";

export default async function PODetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }
  const { id } = await params;
  return <PODetailClient user={user} poId={id} />;
}
