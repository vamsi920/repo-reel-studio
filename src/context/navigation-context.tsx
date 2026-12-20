import React from "react";

export interface NavigationOptions {
  replace?: boolean;
}

export interface NavigationContextValue {
  currentPath: string;
  /**
   * The current URL query string including the leading `?` (or empty).
   * Optional so embedding hosts that predate it keep compiling; treat a
   * missing value as "".
   */
  search?: string;
  conversationId: string | null;
  isNavigating: boolean;
  navigate: (to: string, options?: NavigationOptions) => void;
  /**
   * Browser Back. Optional for embedding hosts; callers fall back to a
   * replace navigation when it is missing.
   */
  goBack?: () => void;
}

const noop = () => {};

const NavigationContext = React.createContext<NavigationContextValue>({
  currentPath: "/",
  search: "",
  conversationId: null,
  isNavigating: false,
  navigate: noop,
});

interface NavigationProviderProps {
  value: NavigationContextValue;
  children: React.ReactNode;
}

export function NavigationProvider({
  value,
  children,
}: NavigationProviderProps) {
  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}

export function useNavigation() {
  return React.useContext(NavigationContext);
}
