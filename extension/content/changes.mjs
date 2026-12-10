// Own only the properties we change; preserve unrelated and later page changes.
export class Changes {
  #entries = new Map();
  hide(element, canApply = () => true) {
    if (canApply() !== true) return false;
    let entry = this.#entries.get(element);
    if (!entry) {
      entry = { display: element.style.getPropertyValue('display'),
        priority: element.style.getPropertyPriority('display'), inert: element.inert };
      this.#entries.set(element, entry);
    } else {
      if (entry.restore) return false;
      if (element.style.getPropertyValue('display') !== 'none' ||
          element.style.getPropertyPriority('display') !== 'important') {
        entry.display = element.style.getPropertyValue('display');
        entry.priority = element.style.getPropertyPriority('display');
      }
      // We write true. A later false is a page change, not our owned value.
      // Preserve it before the observer re-applies the restriction.
      if (element.inert !== true) entry.inert = element.inert;
    }
    if (canApply() !== true) return false;
    element.style.setProperty('display', 'none', 'important');
    if (canApply() !== true) return false;
    element.inert = true;
    if (canApply() !== true) return false;
    return element.ownerDocument.defaultView.getComputedStyle(element).display === 'none' && element.inert;
  }
  get size() { return this.#entries.size; }
  snapshot() { return [...this.#entries].map(([element, original])=>({element,...original})); }
  restore() {
    let confirmed = true;
    for (const [element, entry] of this.#entries) {
      try {
        const display = element.style.getPropertyValue('display');
        const priority = element.style.getPropertyPriority('display');
        const inert = element.inert;
        const ownedDisplay = display === 'none' && priority === 'important';
        // Keep the first restoration target when a partial write needs a retry.
        const goal = entry.restore ??= {
          display: ownedDisplay ? entry.display : display,
          priority: ownedDisplay ? entry.priority : priority,
          inert: inert === true ? entry.inert : inert,
        };
        if (display !== goal.display || priority !== goal.priority) {
          if (goal.display) element.style.setProperty('display', goal.display, goal.priority);
          else element.style.removeProperty('display');
        }
        if (inert !== goal.inert) element.inert = goal.inert;
        if (element.style.getPropertyValue('display') !== goal.display ||
            element.style.getPropertyPriority('display') !== goal.priority ||
            element.inert !== goal.inert) {
          confirmed = false;
          continue;
        }
        this.#entries.delete(element);
      } catch { confirmed = false; }
    }
    return confirmed;
  }
}
