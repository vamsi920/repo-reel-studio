import React from "react";

/**
 * Working directory of the conversation being shown, so titles can leave it
 * out. Undefined where it is unknown (e.g. a shared transcript): titles then
 * show commands and paths in full.
 */
const WorkingDirContext = React.createContext<string | undefined>(undefined);

export const WorkingDirProvider = WorkingDirContext.Provider;

export const useWorkingDir = (): string | undefined =>
  React.useContext(WorkingDirContext);
