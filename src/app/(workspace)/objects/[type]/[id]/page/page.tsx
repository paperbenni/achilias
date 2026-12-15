import { ObjectPage } from "@/components/objects/object-page";
export const metadata = { title: "ILIAS content page" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ type: string; id: string }>;
  searchParams: Promise<{ demo?: string; child?: string }>;
}) {
  const { type, id } = await params;
  const { demo, child } = await searchParams;
  return <ObjectPage type={type} id={id} demo={demo === "1"} child={child} />;
}
