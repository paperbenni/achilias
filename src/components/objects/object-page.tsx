import { validObjectId } from "@/lib/ilias/identifiers";
import { isNativeObjectType } from "@/lib/ilias/items";
import { getObjectState, objectChildIndex } from "@/lib/ilias/object";
import { notFound } from "next/navigation";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { ObjectView } from "./object-view";

export async function ObjectPage({
  type,
  id,
  demo,
  child,
}: {
  type: string;
  id: string;
  demo: boolean;
  child?: string;
}) {
  const normalized = type.toLowerCase();
  if (!isNativeObjectType(normalized) || !validObjectId(id)) notFound();
  let childIndex: number | undefined;
  try {
    childIndex = objectChildIndex(child);
  } catch {
    notFound();
  }
  const state = await getObjectState(normalized, id, demo, childIndex);
  return (
    <WorkspaceView data={state.workspace} view="object">
      <ObjectView state={state} />
    </WorkspaceView>
  );
}