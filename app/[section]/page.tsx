import { notFound } from "next/navigation";
import { Dashboard } from "@/components/dashboard";

export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (section !== "tools" && section !== "mcp-access" && section !== "activity" && section !== "settings") notFound();
  return <Dashboard section={section} />;
}
