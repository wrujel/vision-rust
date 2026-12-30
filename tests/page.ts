import { vi } from "vitest";

function storage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

/** The parts of a page that starting a detector needs: what the browser keeps, and whether anyone looks. */
export function usePage() {
  const tab = storage();
  const document = Object.assign(new EventTarget(), { hidden: false });
  const window = new EventTarget();
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", tab);
  vi.stubGlobal("document", document);
  vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
  return {
    /** What is noted as being tried right now. */
    get trial(): string | null {
      return tab.getItem("vision-rust:trial");
    },
    /** Leaves the note of a page that did not survive this trial. */
    noteTrial: (name: string) => tab.setItem("vision-rust:trial", name),
    show(isSeen: boolean): void {
      document.hidden = !isSeen;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    leave: () => void window.dispatchEvent(new Event("pagehide")),
  };
}
