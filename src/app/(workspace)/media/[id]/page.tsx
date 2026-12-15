import { MediaPage } from "@/components/media/media-page";
export const metadata = { title: "Media file" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ demo?: string }>;
}) {
  const { id } = await params;
  const { demo } = await searchParams;
  return <MediaPage id={id} demo={demo === "1"} />;
}
