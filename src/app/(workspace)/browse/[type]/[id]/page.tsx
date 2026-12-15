import { validObjectId } from "@/lib/ilias/identifiers";
import { notFound } from "next/navigation";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { getWorkspace } from "@/lib/ilias/workspace";
import { isContainerType } from "@/lib/ilias/items";
export default async function Browse({
  params,
  searchParams,
}: {
  params: Promise<{ type: string; id: string }>;
  searchParams: Promise<{ demo?: string; page?: string }>;
}) {
  const { type, id } = await params;
  const { demo, page } = await searchParams;
  const pageNumber = page && /^\d{1,4}$/.test(page) ? Number(page) : 0;
  if (!isContainerType(type) || !validObjectId(id)) notFound();
  return (
    <WorkspaceView
      data={await getWorkspace(demo === "1", type, id, pageNumber)}
      view="browse"
      objectType={type}
      objectId={id}
    />
  );
}
