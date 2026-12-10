import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import DashboardSurface from "./DashboardSurface";

const current={execution_status:"STARTING",duration_minutes:30,record_status:"PENDING"};
afterEach(cleanup);

it("shows preparation guidance in the dashboard before starting a session",()=>{
 const openFocus=vi.fn();
 render(<DashboardSurface current={null} loaded summary={null} goal={null} openFocus={openFocus}/>);
 const panel=within(screen.getByRole("region",{name:"현재 집중과 오늘의 성과"}));
 expect(panel.getByText("시작 예정 보호 설정")).toBeVisible();
 expect(panel.getByText("저장한 설정을 확인한 뒤 시작하세요.")).toBeVisible();
 fireEvent.click(panel.getByRole("button",{name:"집중 세션 상세"}));
 expect(openFocus).toHaveBeenCalledOnce();
});

it("separates pending policy application from confirmed focus in the dashboard",()=>{
 const openFocus=vi.fn();
 const view=render(<DashboardSurface current={current} loaded summary={null} goal={null} openFocus={openFocus}/>);
 const panel=within(screen.getByRole("region",{name:"현재 집중과 오늘의 성과"}));
 expect(panel.getByText("브라우저의 정책 적용을 확인하고 있어요.")).toBeVisible();
 expect(panel.queryByText("집중 중")).not.toBeInTheDocument();
 view.rerender(<DashboardSurface current={{...current,execution_status:"RUNNING"}} loaded summary={null} goal={null} openFocus={openFocus}/>);
 expect(panel.getByText("집중 중")).toBeVisible();
 expect(panel.getByText("남은 집중 시간")).toBeVisible();
 expect(panel.queryByRole("button",{name:"세션 관리"})).not.toBeInTheDocument();
 expect(openFocus).not.toHaveBeenCalled();
});
