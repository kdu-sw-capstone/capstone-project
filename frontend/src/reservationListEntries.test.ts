import {describe, expect, it} from "vitest";
import type {ConfigRecord, ConfigValue} from "./additionalConfigApi";
import {reservationListEntries} from "./reservationListEntries";
import type {TimeWindow} from "./TimeRuleEditor";

const groupA = "7c4ef7e6-fe89-4e5f-a6bd-65122b7cd4a1";
const groupB = "aff62944-8682-420a-b6d9-b6a02099ae31";
const schedule = {
  weekdays: [4, 2], start_local: "09:00", end_local: "18:00",
  end_day_offset: 0, timezone: "Asia/Seoul", start_date: null, end_date: null,
};

function quota(host: string, fields: Partial<ConfigValue> = {}): ConfigRecord {
  return {
    config_id: host, executor_id: "current-browser", version: 1, deleted_at: null,
    saved_state: "SAVED", runtime_apply_state: "PENDING", saved_runtime_revision: 1,
    applied_runtime_revision: null, next_focus_revision: 1, updated_at: "2026-12-03T00:00:00Z",
    value: {
      kind: "SITE_TIME", scope: {host, include_subdomains: true}, enabled: true,
      tracking_scope: "BROWSER_ALWAYS", daily_limit_ms: 60_000, windows: [], ...fields,
    },
  };
}

describe("reservation list entries", () => {
  it("folds equivalent legacy site limits in their original order, including unordered weekdays", () => {
    const youtube = quota("youtube.com", {quota_schedule: schedule});
    const separate = quota("example.org", {quota_schedule: {...schedule, weekdays: [3]}});
    const naver = quota("naver.com", {quota_schedule: {...schedule, weekdays: [2, 4]}});
    const google = quota("google.com", {quota_schedule: schedule});
    expect(reservationListEntries([youtube, separate, naver, google])).toEqual([
      {kind: "group", key: expect.any(String), members: [youtube, naver, google]},
      {kind: "site", row: separate, window: null, showQuota: true},
    ]);
  });

  it("keeps identical quotas from distinct new submissions separate from each other and legacy rows", () => {
    const rows = [
      quota("first.test", {quota_group_id: groupA}),
      quota("second.test", {quota_group_id: groupB}),
      quota("legacy.test"),
      {...quota("other-browser.test", {quota_group_id: groupA}), executor_id: "other-browser"},
    ];
    expect(reservationListEntries(rows)).toEqual(rows.map(row => (
      {kind: "site", row, window: null, showQuota: true}
    )));
  });

  it("groups explicit members with different settings and retains each independent blocking window", () => {
    const firstWindow: TimeWindow = {
      window_id: "monday", enabled: true, kind: "BLOCK_WINDOW",
      when: {recurrence: "ONCE", start_at: "2026-12-07T00:00:00Z", end_at: "2026-12-07T02:00:00Z"},
    };
    const secondWindow = {...firstWindow, window_id: "tuesday", when: {
      recurrence: "ONCE", start_at: "2026-12-08T00:00:00Z", end_at: "2026-12-08T02:00:00Z",
    }} satisfies TimeWindow;
    const a = quota("a.test", {quota_group_id: groupA, windows: [firstWindow]});
    const b = quota("b.test", {
      quota_group_id: groupA, daily_limit_ms: 300_000, enabled: false, quota_schedule: schedule,
      quota_lock: {duration_ms: 60_000, repeat: true},
      windows: [{...firstWindow, kind: "ALLOW_WINDOW"}, secondWindow],
    });
    const c = quota("c.test", {quota_group_id: groupA});
    expect(reservationListEntries([a, b, c])).toEqual([
      {kind: "group", key: expect.any(String), members: [a, b, c]},
      {kind: "site", row: a, window: firstWindow, showQuota: false},
      {kind: "site", row: b, window: secondWindow, showQuota: false},
    ]);
  });

  it("keeps unmatched legacy limits separate when lock, scope, or activation differs", () => {
    const rows = [
      quota("a.test"),
      quota("b.test", {quota_lock: {duration_ms: 60_000, repeat: true}}),
      quota("c.test", {quota_lock: {duration_ms: 60_000, repeat: false}}),
      quota("d.test", {scope: {host: "d.test", include_subdomains: false}}),
      quota("e.test", {enabled: false}),
    ];
    expect(reservationListEntries(rows)).toEqual(rows.map(row => (
      {kind: "site", row, window: null, showQuota: true}
    )));
  });

  it("leaves stored policies and site settings intact after repeated legacy grouping", () => {
    const rows = [
      quota("z.test", {quota_schedule: structuredClone(schedule)}),
      quota("a.test", {quota_schedule: structuredClone(schedule)}),
    ];
    const original = structuredClone(rows);
    const first = reservationListEntries(rows);
    expect(reservationListEntries(rows)).toEqual(first);
    expect(rows).toEqual(original);
    expect(first).toEqual([{kind: "group", key: expect.any(String), members: original}]);
  });
});
