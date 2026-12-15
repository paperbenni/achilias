import { AccountView } from "@/components/workspace/account-view";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { getAccountState } from "@/lib/ilias/account";
export const metadata = { title: "Calendar" };
export default async function Page({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const { demo } = await searchParams;
  const state = await getAccountState("calendar", demo === "1");
  return (
    <WorkspaceView data={state.workspace} view="calendar">
      <AccountView state={state} />
    </WorkspaceView>
  );
}
