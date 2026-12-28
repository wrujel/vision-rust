/** Milliseconds without a key after which typing starts over. */
const PAUSE = 800;

const nameOf = (option: HTMLOptionElement) => option.text.toLowerCase().replace(/^an? /, "");

/**
 * For dropdowns whose list the page draws itself. Two things that such a list does not do alone: the
 * row under the mouse is also the one that Enter takes, so only one stands out. And typing finds a
 * thing by its name: "bic" finds "a bicycle".
 */
export function easyList(select: HTMLSelectElement): void {
  if (!CSS.supports("appearance", "base-select")) return;
  let typed = "";
  let typedAt = 0;

  select.addEventListener("pointermove", ({ target }) => {
    if (target instanceof HTMLOptionElement) target.focus({ preventScroll: true });
  });

  select.addEventListener("keydown", (event) => {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || !select.matches(":open")) return;
    if (event.timeStamp - typedAt > PAUSE) typed = "";
    // Alone, the space bar takes the row that stands out.
    if (event.key === " " && !typed) return;
    event.preventDefault();
    typed += event.key.toLowerCase();
    typedAt = event.timeStamp;
    [...select.options].find((option) => nameOf(option).startsWith(typed))?.focus();
  });
}
