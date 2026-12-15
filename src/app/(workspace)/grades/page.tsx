import { AccountView } from "@/components/workspace/account-view";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { getAccountState } from "@/lib/ilias/account";
export const metadata = { title: "Results & grades" };
export default async function Page({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const { demo } = await searchParams;
  const state = await getAccountState("grades", demo === "1");
  return (
    <WorkspaceView data={state.workspace} view="grades">
      <AccountView state={state} />
    </WorkspaceView>
  );
}
