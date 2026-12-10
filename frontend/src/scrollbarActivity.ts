const scrollTimers = new WeakMap<Element, number>();

document.addEventListener("scroll", event => {
  const target = event.target === document ? document.scrollingElement : event.target;
  if (!(target instanceof Element)) return;
  const pending = scrollTimers.get(target);
  if (pending !== undefined) window.clearTimeout(pending);
  target.setAttribute("data-scrollbar-active", "");
  scrollTimers.set(target, window.setTimeout(() => {
    target.removeAttribute("data-scrollbar-active");
    scrollTimers.delete(target);
  }, 650));
}, {capture: true, passive: true});

document.addEventListener("pointermove", event => {
  document.documentElement.toggleAttribute("data-scrollbar-edge", window.innerWidth - event.clientX <= 18);
}, {passive: true});
document.documentElement.addEventListener("pointerleave", () => {
  document.documentElement.removeAttribute("data-scrollbar-edge");
});
