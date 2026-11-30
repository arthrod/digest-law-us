/**
 * Screen-reader polite clipboard announcer (#5).
 *
 * Writes into `<div class="sr-only" aria-live="polite" aria-atomic="true" data-copy-live>`
 * rendered once by Layout.astro. Clears first and sets on the next animation frame so
 * NVDA and VoiceOver re-announce identical consecutive copy actions.
 */
export function announceCopy(message: string): void {
  const region = document.querySelector<HTMLElement>("[data-copy-live]");
  if (!region) {
    return;
  }
  region.textContent = "";
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}
