import {cleanup, fireEvent, render, screen, within} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {AccessRecords} from "./BehaviorRecords";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["RECORDED_ACCESS","BLOCKED_SITE_ACCESS"])("세션 밖 %s의 정책과 결과를 해당 방문 한 건에서 표시한다", async eventType => {
  const blocked = eventType==="BLOCKED_SITE_ACCESS";
  const host = "example.org";
  const row = {
    event_id:"outside-1", session_id:null, scope:"SESSIONLESS", occurred_at:"2026-11-20T08:00:00Z",
    target_host:host, target_key:"SITE:"+host, event_type:eventType, reason:blocked?"USER_SITE":"RECORD",
    target_access_index:null, is_repeat:null, site_id:"7", policy_version:3, purpose:"DISTRACTION",
    matched_policy_host:host, quality:"CONFIRMED",
  };
  const site = {site_id:"7", version:3, canonical_host:host, purpose:"DISTRACTION", include_subdomains:true,
    access_policy:blocked?"BLOCK":"RECORD", ...(blocked?{block_timing:"ALWAYS"}:{})};
  const json = (data: unknown) => new Response(JSON.stringify(data));
  const urls: string[]=[];
  vi.stubGlobal("fetch",vi.fn(async (url:string) => {
    urls.push(url);
    if(url.endsWith("/access-events/outside-1")) return json({...row,snapshot:null,policy:{sites:[site]}});
    if(url.includes("/access-events?")) return json({items:[row],next_cursor:null});
    if(url.includes("/sessions?")) return json({items:[],next_cursor:null});
    if(url.includes("/statistics")) return json({quality:"COMPLETE"});
    throw Error(url);
  }));
  render(<AccessRecords initialHost="" initialRange={{from:"",to:""}} settings={()=>{}}/>);
  const list = within(await screen.findByRole("table",{name:"접근 목록"}));
  const visit = within(await list.findByRole("row",{name:/example\.org/}));
  expect(visit.getByText("세션 밖")).toBeVisible();
  expect(visit.getByText("방해")).toBeVisible();
  expect(visit.getByRole("cell",{name:"해당 없음"})).toBeVisible();
  expect(visit.queryByText("처음")).not.toBeInTheDocument();
  const before=urls.length;
  fireEvent.click(visit.getByRole("button",{name:/상세/}));
  const dialog = within(await screen.findByRole("dialog",{name:"행동 기록 상세"}));
  expect(dialog.getByText("해당 없음")).toBeVisible();
  expect(dialog.getByText(/세션 밖 · example\.org/)).toBeVisible();
  fireEvent.click(dialog.getByRole("button",{name:"추가 정보"}));
  expect(dialog.getByText("세션 밖")).toBeVisible();
  const policy=dialog.getByRole("heading",{name:"발생 당시 적용 정책"}).closest("section");
  expect(policy).toHaveTextContent("정책 버전: 3");
  expect(policy).toHaveTextContent(blocked?"상시 적용":"허용");
  expect(dialog.queryByText(/같은 세션의 이 대상 접근|첫 접근/)).not.toBeInTheDocument();
  expect(urls.slice(before)).toEqual(["/api/v1/access-events/outside-1"]);
});
