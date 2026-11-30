import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type PropsWithChildren,
} from "react";
import type { ExperienceMode } from "@omini/shared";
import { useSession } from "./auth/session";
import { initialExperience, entryIntentMode } from "./auth/entry";
import { usePathname, useGlobalSearchParams } from "expo-router";
const Context = createContext<{
  mode: ExperienceMode | null;
  setMode: (mode: ExperienceMode) => void;
  catalogSource: "real" | "demo";
  setCatalogSource: (source: "real" | "demo") => void;
} | null>(null);
export function ModeProvider({ children }: PropsWithChildren) {
  const { state, manager } = useSession();
  const user = state.user;
  const owner = user ? `${user.id}:${state.entryRevision ?? 0}` : null;
  const pathname = usePathname(),
    params = useGlobalSearchParams();
  const entry = useRef<{ owner: string | null; intent: ExperienceMode | null }>(
    { owner: null, intent: null },
  );
  if (entry.current.owner !== owner)
    entry.current = {
      owner,
      intent: owner ? entryIntentMode(pathname, params) : null,
    };
  const hint = entry.current.intent;
  const preferred =
    user && hint && user.profiles[hint] ? hint : initialExperience(user);
  const [selection, setSelection] = useState<{
    userId: string | null;
    mode: ExperienceMode | null;
  }>({ userId: null, mode: null });
  // Derive immediately on identity changes; do not let stale demo/other-account modes leak across sessions.
  const mode = user
    ? selection.userId === owner &&
      selection.mode &&
      user.profiles[selection.mode]
      ? selection.mode
      : preferred
    : selection.userId === null
      ? selection.mode
      : null;
  const userId = owner;
  useEffect(() => {
    if (
      userId &&
      state.status === "authenticated" &&
      pathname !== "/" &&
      pathname !== "/login" &&
      pathname !== "/register"
    )
      manager.completeInitialEntry();
  }, [userId, state.status, pathname, manager]);
  const [demoOwner, setDemoOwner] = useState<string | null | undefined>(
    undefined,
  );
  const catalogSource = demoOwner === userId ? "demo" : "real";
  const setCatalogSource = (source: "real" | "demo") =>
    setDemoOwner(source === "demo" ? userId : undefined);
  useEffect(() => {
    setDemoOwner(undefined);
    setSelection((previous) =>
      previous.userId === userId ? previous : { userId, mode: preferred },
    );
  }, [userId, preferred]);

  const setMode = (next: ExperienceMode) => {
    if (!user || user.profiles[next])
      setSelection({ userId: owner, mode: next });
  };
  return (
    <Context.Provider
      value={{ mode, setMode, catalogSource, setCatalogSource }}
    >
      {children}
    </Context.Provider>
  );
}
export function useMode() {
  const value = useContext(Context);
  if (!value) throw new Error("ModeProvider missing");
  return value;
}
