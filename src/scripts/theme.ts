const DARK = "dark",
  LIGHT = "light",
  THEME_KEY = "theme",
  TOGGLE_SELECTOR = "[data-theme-toggle], #theme-btn";

// Light is the default. The OS preference is not consulted — dark is opt-in
// through the toggle, and once chosen it is the reader's until they change it.
function getPreferredTheme(): string {
  return localStorage.getItem(THEME_KEY) ?? LIGHT;
}

// Reuse the value already set by the inline FOUC-prevention script if available.
let themeValue: string =
  (window as unknown as { __theme?: { value: string } }).__theme?.value ??
  getPreferredTheme();

function reflect(): void {
  // documentElement is the same node as firstElementChild on an HTML
  // document, but typed HTMLElement (dataset exists) and never null.
  const actionLabel =
      themeValue === DARK ? "Switch to light theme" : "Switch to dark theme",
    root = document.documentElement;
  root.dataset.theme = themeValue;
  root.classList.toggle("dark", themeValue === DARK);
  for (const btn of document.querySelectorAll<HTMLElement>(TOGGLE_SELECTOR)) {
    btn.setAttribute("aria-label", actionLabel);
    btn.setAttribute("title", actionLabel);
  }

  // Fill <meta name="theme-color"> with the computed background colour so
  // Android's browser chrome matches the page background.
  // oxlint-disable-next-line eslint/one-var -- must read the style after dataset.theme/class are set above
  const bg = window.getComputedStyle(document.body).backgroundColor;
  document
    .querySelector("meta[name='theme-color']")
    ?.setAttribute("content", bg);
}

function persist(): void {
  localStorage.setItem(THEME_KEY, themeValue);
  reflect();
}

function onToggleClick(): void {
  themeValue = themeValue === LIGHT ? DARK : LIGHT;
  persist();
}

function setup(): void {
  reflect();
  for (const btn of document.querySelectorAll<HTMLElement>(TOGGLE_SELECTOR)) {
    if (btn.dataset.themeBound === "1") {
      continue;
    }
    btn.dataset.themeBound = "1";
    btn.addEventListener("click", onToggleClick);
  }
}

setup();

// Re-run after View Transitions navigation.
document.addEventListener("astro:after-swap", setup);

// Carry the theme-color value across View Transitions to prevent the
// Android navigation bar from flashing during page transitions.
document.addEventListener("astro:before-swap", (event) => {
  const color = document
    .querySelector("meta[name='theme-color']")
    ?.getAttribute("content");
  if (color) {
    (event as { newDocument: Document }).newDocument
      .querySelector("meta[name='theme-color']")
      ?.setAttribute("content", color);
  }
});
