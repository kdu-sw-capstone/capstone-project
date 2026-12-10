// Public links select a screen only after the existing authentication gate succeeds.
export const workspaceViews = ["dashboard", "sites", "sessions", "logs", "statistics", "reservations", "account"] as const;
export type WorkspaceView = typeof workspaceViews[number];
export function requestedWorkspaceView(search: string): WorkspaceView {
  const values = new URLSearchParams(search).getAll("view");
  if (values.length !== 1) return "dashboard";
  if (values[0] === "focus") return "sessions";
  return workspaceViews.find(view => view === values[0]) ?? "dashboard";
}
