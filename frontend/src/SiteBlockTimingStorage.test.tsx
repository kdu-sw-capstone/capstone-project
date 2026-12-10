import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import MemberApp from "./MemberApp";
import {clearCsrf} from "./api";

afterEach(() => {
  cleanup();
  clearCsrf();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

function openSites(responseMode: "match" | "changed" | "missing") {
  const writes: Record<string, unknown>[] = [];
  let site: Record<string, unknown> | null = null;
  window.history.replaceState(null, "", "/?view=sites");
  const json = (value: unknown) => new Response(JSON.stringify(value));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/capabilities")) return json({items:[{feature_code:"BROWSER_SITE_POLICY_CATALOGUE",status:"SUPPORTED"}]});
    if (url.endsWith("/auth/me")) return json({user_id:"1", display_name:"Tester", providers:["EMAIL"]});
    if (url.endsWith("/auth/csrf")) return json({csrf_token:"test"});
    if (url.endsWith("/extension-installations")) return json([{executor_id:"11111111-1111-4111-8111-111111111111"}]);
    if (url.endsWith("/sites") && init?.method==="POST") {
      const intent = JSON.parse(String(init.body));
      writes.push(intent);
      const response = {...intent, canonical_host:intent.url, site_id:"1", version:1};
      if (responseMode==="missing") delete response.block_timing;
      site = responseMode==="changed" ? {...response,block_timing:"FOCUS"} : response;
      return json(response);
    }
    if (url.endsWith("/sites")) return json({items:site?[site]:[], next_cursor:null});
    return new Response(null,{status:404});
  }));
  render(<MemberApp/>);
  return writes;
}

async function enterBlockedSite() {
  await screen.findByText("아직 등록한 사이트가 없어요");
  fireEvent.click(screen.getAllByRole("button",{name:"사이트 추가"})[0]);
  fireEvent.change(screen.getByLabelText("사이트 주소"),{target:{value:"example.org"}});
  fireEvent.change(screen.getByLabelText("사이트 이름",{exact:true}),{target:{value:"Example"}});
}

it("기본 제품은 상시 설정을 비활성화하고 기존 집중 세션 요청 형식을 유지한다",async () => {
  vi.stubEnv("VITE_SITE_BLOCK_TIMING_STORAGE","");
  const writes=openSites("match");
  await enterBlockedSite();
  expect(screen.getByRole("radio",{name:"상시 적용"})).toBeDisabled();
  expect(screen.getByRole("radio",{name:"집중 세션"})).toBeChecked();
  fireEvent.click(screen.getByRole("button",{name:"저장"}));
  await screen.findByText("전체 차단 · 집중 세션");
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toHaveProperty("block_timing");
});

it.each(["match","changed","missing"] as const)("상시 설정은 저장 응답과 재조회가 일치해야 표시한다 (%s)",async mode => {
  vi.stubEnv("VITE_SITE_BLOCK_TIMING_STORAGE","true");
  const writes=openSites(mode);
  await enterBlockedSite();
  fireEvent.click(screen.getByRole("radio",{name:"상시 적용"}));
  fireEvent.click(screen.getByRole("button",{name:"저장"}));
  if(mode==="match") {
    expect(await screen.findByText("전체 차단 · 상시 설정")).toContainElement(screen.getByText("(적용 상태 미확인)"));
    expect(screen.getByText("상시 차단 설정을 저장했습니다.")).toBeVisible();
  } else {
    await screen.findByRole("alert");
    expect(screen.getByRole("radio",{name:"상시 적용"})).toBeChecked();
    expect(screen.getByLabelText("사이트 주소")).toHaveValue("example.org");
  }
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({purpose:"DISTRACTION",access_policy:"BLOCK",block_timing:"ALWAYS"});
});

it.each(["immediate", "settled", "background-refresh"] as const)("설치의 상시 정책 적용을 확인하고 목록에 표시한다 (%s)",async(mode)=>{
  vi.stubEnv("VITE_SITE_BLOCK_TIMING_STORAGE","true");vi.stubEnv("VITE_EXTENSION_ID","a".repeat(32));
  const executor="11111111-1111-4111-8111-111111111111",hints:unknown[]=[];
  let postSaveReads=0;
  vi.stubGlobal("chrome",{runtime:{sendMessage:(_id:string,m:{request_id:string;type:string;payload?:unknown},callback:(r:unknown)=>void)=>{
    let data;
    if(m.type==="FOCURVE_BROWSER_ACCOUNT_STATUS")data={linked:true,executor_id:executor};
    else if(m.type==="FOCURVE_WEB_SITES_STATUS"||m.type==="FOCURVE_WEB_SITES_CHANGED"){
      if(m.type==="FOCURVE_WEB_SITES_CHANGED")hints.push(m.payload);
      if(m.type==="FOCURVE_WEB_SITES_STATUS"&&hints.length>0)postSaveReads++;
      const supported=mode==="immediate"
        ? m.type==="FOCURVE_WEB_SITES_CHANGED"
        : postSaveReads>=(mode==="background-refresh"?4:1);
      data={executor_id:executor,site_runtime_supported:supported};
    }else data={};
    callback({request_id:m.request_id,status:"OK",data});
  }}});
  openSites("match");await enterBlockedSite();
  fireEvent.click(screen.getByRole("radio",{name:"상시 적용"}));
  fireEvent.click(screen.getByRole("button",{name:"저장"}));
  if(mode==="background-refresh")await screen.findByText("(적용 상태 미확인)");
  await screen.findByText("전체 차단 · 상시 적용",undefined,{timeout:12000});
  expect(screen.getByText("상시 차단 설정을 저장했습니다.")).toBeVisible();
  await waitFor(()=>expect(hints).toEqual([{owner_user_id:"1",executor_id:executor}]));
},15000);
