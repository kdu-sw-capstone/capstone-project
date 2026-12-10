import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,describe,expect,it} from "vitest";
import {ChartPoint,MissingPoint} from "./StatisticsChartFrame";
afterEach(cleanup);
describe("supplied point inspection",()=>{
 it("opens by touch and closes with Escape without changing the value",()=>{render(<ChartPoint x={100} y={75} label="2.5" description="2026-11-18 · 2.5분"/>);const hit=screen.getByRole("button");fireEvent.focus(hit);fireEvent.click(hit);expect(screen.getByRole("tooltip").textContent).toBe("2026-11-18 · 2.5분");fireEvent.keyDown(hit,{key:"Escape"});expect(screen.queryByRole("tooltip")).toBeNull();expect(screen.getByText("2.5")).toBeTruthy();});
 it("keeps a confirmed zero inspectable and missing data noninteractive",()=>{const {container}=render(<><ChartPoint x={0} y={100} label="0" zero description="확인된 0분"/><MissingPoint x={50} label="미수집"/></>);expect(screen.getAllByRole("button")).toHaveLength(1);fireEvent.mouseEnter(screen.getByRole("button"));expect(screen.getByRole("tooltip").textContent).toBe("확인된 0분");expect(container.querySelector(".statistics-chart-missing")?.textContent).toBe("—");fireEvent.mouseLeave(screen.getByRole("button"));expect(screen.queryByRole("tooltip")).toBeNull();});
});
