import {render,screen,fireEvent} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {Sidebar} from "./UiLayout";
import {requestedWorkspaceView} from "./workspaceNavigation";
vi.mock("./api",()=>({request:vi.fn().mockResolvedValue([]),message:()=>"조회 실패"}));
it("opens the dedicated reservation view instead of account settings",()=>{const select=vi.fn();render(<Sidebar tab="reservations" onSelect={select}/>);const button=screen.getByRole("button",{name:"예약 관리"});fireEvent.click(button);expect(select).toHaveBeenCalledWith("reservations");expect(button).toHaveAttribute("aria-pressed","true");expect(requestedWorkspaceView("?view=reservations")).toBe("reservations");});
