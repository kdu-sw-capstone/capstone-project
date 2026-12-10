import {render,screen,fireEvent,cleanup,waitFor} from "@testing-library/react";
import {afterEach,it,expect,vi} from "vitest";
import Focus from "./FocusSessions";
import {request,UiError} from "./api";

vi.mock("./api",async original=>({...await original<typeof import("./api")>(),request:vi.fn()}));
const owner="duration-fixture";
afterEach(()=>{
 cleanup();
 localStorage.removeItem("focurve.timer.minutes:"+owner);
 vi.resetAllMocks();
});

it("persists valid typed minutes without START and keeps invalid drafts from overwriting them",async()=>{
 vi.mocked(request).mockRejectedValue(new UiError("Synthetic unavailable"));
 const props={owner,settings:()=>{},records:()=>{}};
 const view=render(<Focus {...props}/>);
 await waitFor(()=>expect(document.querySelector(".focus-global-error")).toBeInTheDocument());
 const input=screen.getByRole("spinbutton",{name:"집중 시간 (분)"});
 fireEvent.change(input,{target:{value:"37"}});
 expect(input).toHaveValue(37);
 fireEvent.change(input,{target:{value:"181"}});
 expect(input).toBeInvalid();
 expect(screen.getByRole("button",{name:"집중 시작"})).toBeDisabled();
 view.unmount();
 render(<Focus {...props}/>);
 await waitFor(()=>expect(document.querySelector(".focus-global-error")).toBeInTheDocument());
 expect(screen.getByRole("spinbutton",{name:"집중 시간 (분)"})).toHaveValue(37);
 expect(vi.mocked(request).mock.calls.every(c=>c[1]===undefined||c[1]==="GET")).toBe(true);
});
