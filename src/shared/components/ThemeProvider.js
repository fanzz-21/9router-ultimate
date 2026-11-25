"use client";

import { useEffect } from "react";
import useThemeStore from "@/store/themeStore";

export function ThemeProvider({ children }) {
  const setServerTheme = useThemeStore((state) => state.setServerTheme);
  const colorMode = useThemeStore((state) => state.colorMode);
  const setColorMode = useThemeStore((state) => state.setColorMode);

  // Read the stored colour mode after hydration. The head script already painted the right mode,
  // this only syncs the store to it.
  useEffect(() => {
    setServerTheme();
  }, [setServerTheme]);

  // While following the system, react to the OS switching between light and dark.
  useEffect(() => {
    if (colorMode !== "system" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setColorMode("system", { persist: false });
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [colorMode, setColorMode]);

  return <>{children}</>;
}
