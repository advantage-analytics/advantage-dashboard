/**
 * `@/lib/workspace/actions` in the workspace-switch harness: records each
 * call on `window.workspaceSwitchCalls` and resolves, the way a refused id
 * does, so nothing navigates away from the harness.
 */
declare global {
  interface Window {
    workspaceSwitchCalls?: string[];
  }
}

export async function setActiveWorkspace(workspaceId: string): Promise<void> {
  (window.workspaceSwitchCalls ??= []).push(workspaceId);
}
