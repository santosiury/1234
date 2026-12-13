// Minimal typing for the one react-dom entry point the panel uses (React 19
// ships no types and @types/react-dom is not installed).
declare module "react-dom/client" {
  import type { ReactNode } from "react";
  export interface Root {
    render(children: ReactNode): void;
    unmount(): void;
  }
  export function createRoot(container: Element | DocumentFragment): Root;
}
