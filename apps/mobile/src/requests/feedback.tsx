import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";
import { useSession } from "../auth/session";
const Context = createContext<{
  sent: { owner: string; id: string; generation: number } | null;
  confirm: (owner: string, id: string, generation: number) => void;
  clear: () => void;
} | null>(null);
export function RequestFeedbackProvider({ children }: PropsWithChildren) {
  const { state, manager } = useSession();
  const [sent, setSent] = useState<{
    owner: string;
    id: string;
    generation: number;
  } | null>(null);
  useEffect(() => setSent(null), [state.user?.id, state.entryRevision]);
  const confirm = useCallback(
      (owner: string, id: string, generation: number) => {
        if (
          manager.state.user?.id === owner &&
          (manager.state.entryRevision ?? 0) === generation
        )
          setSent({ owner, id, generation });
      },
      [manager],
    ),
    clear = useCallback(() => setSent(null), []);
  return (
    <Context.Provider value={{ sent, confirm, clear }}>
      {children}
    </Context.Provider>
  );
}
export function useRequestFeedback() {
  const ctx = useContext(Context);
  const { state } = useSession();
  if (!ctx) throw Error("RequestFeedbackProvider missing");
  return {
    ...ctx,
    sent:
      ctx.sent?.owner === state.user?.id &&
      ctx.sent?.generation === (state.entryRevision ?? 0)
        ? ctx.sent
        : null,
  };
}
