import {act,renderHook} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {useHourlyChartMotion} from "./useHourlyChartMotion";

afterEach(()=>{
 vi.restoreAllMocks();
 vi.unstubAllGlobals();
});

it("tweens previous line heights across a loading gap and starts bars at zero",()=>{
 let clock=0;
 let nextFrame:FrameRequestCallback|undefined;
 vi.spyOn(performance,"now").mockImplementation(()=>clock);
 vi.stubGlobal("matchMedia",()=>({matches:false}));
 vi.spyOn(window,"requestAnimationFrame").mockImplementation(callback=>{nextFrame=callback;return 1;});
 vi.spyOn(window,"cancelAnimationFrame").mockImplementation(()=>{nextFrame=undefined;});
 const advance=(elapsed:number)=>act(()=>{
  clock+=elapsed;
  const callback=nextFrame;
  nextFrame=undefined;
  callback?.(clock);
 });
 const {result,rerender}=renderHook(({period,bars,ready,value,max})=>
  useHourlyChartMotion("account",period,bars,ready,[{FOCUS:value}],max),
  {initialProps:{period:"today",bars:false,ready:true,value:4,max:8}});

 expect(result.current(0,"FOCUS",4)).toBe(0);
 advance(220);
 expect(result.current(0,"FOCUS",4)).toBeCloseTo(3.5);
 advance(220);
 expect(result.current(0,"FOCUS",4)).toBe(4);

 rerender({period:"yesterday",bars:false,ready:false,value:0,max:20});
 rerender({period:"yesterday",bars:false,ready:true,value:15,max:20});
 expect(result.current(0,"FOCUS",15)).toBe(10);
 advance(220);
 expect(result.current(0,"FOCUS",15)).toBeCloseTo(14.375);
 advance(220);
 expect(result.current(0,"FOCUS",15)).toBe(15);

 rerender({period:"yesterday",bars:true,ready:true,value:15,max:20});
 expect(result.current(0,"FOCUS",15)).toBe(0);
});

it("draws the final value immediately when reduced motion is enabled",()=>{
 vi.stubGlobal("matchMedia",()=>({matches:true}));
 const {result}=renderHook(()=>useHourlyChartMotion("account","today",false,true,[{GENERAL:6}],10));
 expect(result.current(0,"GENERAL",6)).toBe(6);
});
