import {render,screen,cleanup} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import DailyFocusGoal from "./DailyFocusGoal";
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("compact goal displays the saved target without inventing confirmed time",async()=>{vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({goal_minutes:180,timezone:"UTC",version:1,goal_effective_date:"2026-11-16",updated_at:null,confirmed_ms:null,last_confirmed_at:null,date:"2026-11-16",time_status:"CONFIRMED"}),{headers:{"Content-Type":"application/json"}})));render(<DailyFocusGoal owner="A" compact/>);await screen.findByText("집중량 확인 필요");expect(screen.getByText("목표 3시간 0분")).toBeVisible();expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();});
