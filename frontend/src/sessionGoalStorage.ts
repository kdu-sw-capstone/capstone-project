export const SESSION_GOAL_LENGTH = 80;
export const sessionGoalChanged="focurve:session-goal-changed";

function goalKey(owner: string, sessionId: string) {
  return "focurve.session-goal:" + JSON.stringify([owner, sessionId]);
}

export function readSessionGoal(owner: string | undefined, sessionId: string | undefined): string | null | undefined {
  if (!owner || !sessionId) return undefined;
  try {
    const saved = localStorage.getItem(goalKey(owner, sessionId));
    if (saved === null) return undefined;
    return saved.trim() || null;
  } catch {
    return undefined;
  }
}

export function saveSessionGoal(owner: string, sessionId: string, goal: string) {
  try {
    const key = goalKey(owner, sessionId);
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, goal.trim());
      window.dispatchEvent(new Event(sessionGoalChanged));
    }
    return true;
  } catch {
    return false;
  }
}

function draftKey(owner: string) {
  return "focurve.session-goal-draft:" + owner;
}

export function readSessionGoalDraft(owner: string | undefined) {
  if (!owner) return "";
  try { return localStorage.getItem(draftKey(owner)) ?? ""; }
  catch { return ""; }
}

export function saveSessionGoalDraft(owner: string, goal: string) {
  try {
    const key = draftKey(owner);
    if (goal) {
      localStorage.setItem(key, goal);
      localStorage.setItem(key+":selected-at", String(Date.now()));
    } else {
      localStorage.removeItem(key);
      localStorage.removeItem(key+":selected-at");
    }
    return true;
  } catch {
    return false;
  }
}

export function readGoalSelectedBeforeStart(owner:string,startedAt:string|undefined){
  try {
    const goal=readSessionGoalDraft(owner);
    if(!goal)return "";
    const stored=localStorage.getItem(draftKey(owner)+":selected-at");
    const selected=stored===null?readFocusItems(owner).find(item=>item.name===goal)?.savedAt??0:Number(stored);
    const start=Date.parse(startedAt??"");
    return selected>0&&selected<=start?goal:"";
  } catch {
    return "";
  }
}

export type FocusItem = {day: string; name: string; done: boolean; savedAt: number};
export const focusListChanged = "focurve:focus-list-changed";
const itemPrefix = (owner: string) => "focurve.focus-item:" + JSON.stringify(owner) + ":";
const itemKey = (owner: string, name: string) => itemPrefix(owner) + JSON.stringify(name);

export function readFocusItems(owner: string, from?: string, to = from): FocusItem[] {
  const rows = new Map<string, FocusItem>(), prefix = itemPrefix(owner);
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const row = JSON.parse(localStorage.getItem(key) ?? "null");
      if (!row || typeof row.name !== "string" || !row.name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
          typeof row.done !== "boolean" || !Number.isFinite(row.savedAt)) continue;
      const canonical = itemKey(owner, row.name);
      const legacy = prefix + JSON.stringify([row.day, row.name]);
      if (key !== canonical && key !== legacy) continue;
      if (from && row.day < from || to && row.day > to) continue;
      const previous = rows.get(row.name);
      // Old versions saved one item per day. The newest day supplies its status
      // until a user edits the reusable goal, whose key takes priority on ties.
      if (!previous || row.day > previous.day || (row.day === previous.day && key === canonical))
        rows.set(row.name, row);
    } catch { /* Ignore a damaged item while retaining the other goals. */ }
  }
  return Array.from(rows.values());
}

// The date records the latest use. A new day or session reuses the same task.
export function storeFocusItem(owner: string, day: string, name: string) {
  name = name.trim();
  if (!owner || !name || name.length > SESSION_GOAL_LENGTH) return false;
  try {
    const previous = readFocusItems(owner).find(row => row.name === name);
    if (previous && previous.day >= day) return true;
    // Retain the persisted shape for goals shared with older open tabs.
    if (previous) localStorage.setItem(itemPrefix(owner) + JSON.stringify([previous.day, name]), JSON.stringify(previous));
    localStorage.setItem(itemKey(owner, name), JSON.stringify({day, name, done: previous?.done ?? false, savedAt: Date.now()}));
    window.dispatchEvent(new CustomEvent(focusListChanged, {detail: owner}));
    return true;
  } catch { return false; }
}
