import { PeerReviewPage } from "@/components/exercises/peer-review-page";
export const metadata = { title: "Give peer feedback" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ exerciseId: string; unitId: string }>;
  searchParams: Promise<{ demo?: string; peer?: string }>;
}) {
  const { exerciseId, unitId } = await params;
  const { demo, peer } = await searchParams;
  return (
    <PeerReviewPage
      exerciseId={exerciseId}
      unitId={unitId}
      peerId={peer || undefined}
      demo={demo === "1"}
    />
  );
}
