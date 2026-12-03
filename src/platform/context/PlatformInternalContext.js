import { createContext, useContext } from "react";

export const PlatformInternalContext = createContext(null);

export function usePlatform() {
  return useContext(PlatformInternalContext);
}
