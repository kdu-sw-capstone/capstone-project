import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {act,cleanup,render,screen,waitFor} from "@testing-library/react";
import {createHash,webcrypto} from "node:crypto";
import {TextEncoder} from "node:util";
import {validateAnalysisNotice,useDeploymentAnalysisNotice} from "./analysisDeployment";
const text="fixture public notice, not a selected product notice";const sha=createHash("sha256").update(text).digest("hex");const digest=(b:Uint8Array)=>webcrypto.subtle.digest("SHA-256",b);
beforeEach(()=>vi.stubGlobal("TextEncoder",TextEncoder));
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.unstubAllGlobals();});
it("exact raw notice and version can be supplied only after SHA256 verification",async()=>{expect(await validateAnalysisNotice({version:"fixture-v1",text,textSha256:sha},digest)).toEqual({version:"fixture-v1",text});});
it("missing, changed, added and invalid notice data or unavailable digest cannot enable a notice",async()=>{for(const input of [undefined,{version:"fixture-v1",text,textSha256:"0".repeat(64)},{version:"fixture-v1",text:text+"changed",textSha256:sha},{version:" ",text,textSha256:sha},{version:"fixture-v1",text,textSha256:sha,extra:true}])expect(await validateAnalysisNotice(input,digest)).toBeUndefined();expect(await validateAnalysisNotice({version:"fixture-v1",text,textSha256:sha},async()=>{throw Error("fixture crypto failure");})).toBeUndefined();});
function View(){const notice=useDeploymentAnalysisNotice();return <p>{notice?.version??"NO_APPROVED_NOTICE"}</p>;}
it("absent public build fields remain disabled without any API",async()=>{for(const k of ["VITE_FOCURVE_ANALYSIS_NOTICE_VERSION","VITE_FOCURVE_ANALYSIS_NOTICE_TEXT","VITE_FOCURVE_ANALYSIS_NOTICE_SHA256"])vi.stubEnv(k,"");vi.stubGlobal("crypto",{subtle:webcrypto.subtle});render(<View/>);await act(async()=>{});expect(screen.getByText("NO_APPROVED_NOTICE")).toBeInTheDocument();});
it("a retired digest result is not published after unmount",async()=>{vi.stubEnv("VITE_FOCURVE_ANALYSIS_NOTICE_VERSION","fixture-v1");vi.stubEnv("VITE_FOCURVE_ANALYSIS_NOTICE_TEXT",text);vi.stubEnv("VITE_FOCURVE_ANALYSIS_NOTICE_SHA256",sha);let resolve!:(x:ArrayBuffer)=>void;vi.stubGlobal("crypto",{subtle:{digest:()=>new Promise<ArrayBuffer>(r=>{resolve=r;})}});const view=render(<View/>);await waitFor(()=>expect(resolve).toBeTypeOf("function"));view.unmount();await act(async()=>resolve(Uint8Array.from(Buffer.from(sha,"hex")).buffer));expect(screen.queryByText("fixture-v1")).not.toBeInTheDocument();});
