import { ObjectPage } from "@/components/objects/object-page";
export const metadata = { title: "ILIAS object" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ type: string; id: string }>;
  searchParams: Promise<{ demo?: string }>;
}) {
  const { type, id } = await params;
  const { demo } = await searchParams;
  return <ObjectPage type={type} id={id} demo={demo === "1"} />;
}
