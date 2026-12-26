import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useProjects, useServerConfigs } from "./entities";

// The first No project task normally creates the server folder. Keep the placeholder
// local until sync returns its actual project id, and never enqueue a turn against it.
export const OFFLINE_SCRATCH_ID = ProjectId.make("t3science-offline-scratch");

export function useDraftProjects() {
  const projects = useProjects();
  const configs = useServerConfigs();
  const gt = useGT();
  const extra: EnvironmentProject[] = [];
  for (const [environmentId, config] of configs) {
    if (
      !config.offlineWorkspace ||
      !config.scratchWorkspaceRoot ||
      projects.some(
        (p) =>
          p.environmentId === environmentId && isScratchProject(p, config.scratchWorkspaceRoot),
      )
    )
      continue;
    extra.push({
      environmentId,
      id: OFFLINE_SCRATCH_ID,
      title: gt`No project`,
      isScratch: true,
      workspaceRoot: config.scratchWorkspaceRoot,
      defaultModelSelection: null,
      scripts: [],
      createdAt: config.serverTime ?? "1970-01-01T00:00:00.000Z",
      updatedAt: config.serverTime ?? "1970-01-01T00:00:00.000Z",
    });
  }
  return extra.length ? [...projects, ...extra] : projects;
}
