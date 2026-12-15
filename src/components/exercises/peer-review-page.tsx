import { validObjectId } from "@/lib/ilias/identifiers";
import { getPeerReviewState } from "@/lib/ilias/exercise";
import { notFound } from "next/navigation";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { PeerReviewView } from "./peer-review-view";

export async function PeerReviewPage({
  exerciseId,
  unitId,
  peerId,
  demo,
}: {
  exerciseId: string;
  unitId: string;
  peerId?: string;
  demo: boolean;
}) {
  if (
    !validObjectId(exerciseId) ||
    !validObjectId(unitId) ||
    (peerId !== undefined && !validObjectId(peerId)) ||
    (demo && exerciseId !== "401")
  )
    notFound();
  const state = await getPeerReviewState(exerciseId, unitId, peerId, demo);
  return (
    <WorkspaceView data={state.workspace} view="exercise">
      <PeerReviewView key={peerId || "list"} state={state} />
    </WorkspaceView>
  );
}