import {act, renderHook, waitFor} from "@testing-library/react";
import {beforeEach, expect, it, vi} from "vitest";
import {browserAccountStatus, connectExecution} from "./executionWake";
import {useCurrentExecution} from "./useCurrentExecution";

vi.mock("./executionWake", () => ({browserAccountStatus:vi.fn(), connectExecution:vi.fn()}));
const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
function nextLookup() {
  let finish!: (status:Awaited<ReturnType<typeof browserAccountStatus>>) => void;
  vi.mocked(browserAccountStatus).mockImplementationOnce(() => new Promise(resolve => { finish=resolve; }));
  return (status:Awaited<ReturnType<typeof browserAccountStatus>>) => act(async () => {finish(status);});
}
beforeEach(() => {
  vi.mocked(browserAccountStatus).mockReset().mockResolvedValue({linked:true,executor_id:first});
  vi.mocked(connectExecution).mockReset().mockResolvedValue(null);
});

it("keeps the same owner's installation while the sidebar link status is being rechecked", async () => {
  const {result,rerender}=renderHook(({linked})=>useCurrentExecution("member",linked),{initialProps:{linked:false}});
  await waitFor(()=>expect(result.current).toBe(first));

  const finish=nextLookup();
  rerender({linked:true});
  expect(browserAccountStatus).toHaveBeenCalledTimes(2);
  expect(result.current).toBe(first);
  await finish({linked:true,executor_id:first});
  expect(result.current).toBe(first);

  const unlink=nextLookup();
  rerender({linked:false});
  await unlink({linked:false});
  expect(result.current).toBeNull();
  expect(connectExecution).not.toHaveBeenCalled();
});

it("never exposes the previous owner's installation and ignores their outstanding reply", async () => {
  const seen: (string|null)[]=[];
  const {result,rerender}=renderHook(({owner})=>{
    const id=useCurrentExecution(owner,true);
    if(owner==="other")seen.push(id);
    return id;
  },{initialProps:{owner:"member"}});
  await waitFor(()=>expect(result.current).toBe(first));
  const oldReply=nextLookup();
  act(()=>window.dispatchEvent(new Event("focus")));

  const newReply=nextLookup();
  rerender({owner:"other"});
  expect(result.current).toBeNull();
  await oldReply({linked:true,executor_id:first});
  expect(result.current).toBeNull();
  await newReply({linked:true,executor_id:second});
  expect(result.current).toBe(second);
  expect(seen).not.toContain(first);
});

it("clears immediately on expired authentication and ignores a pending status reply", async () => {
  const {result}=renderHook(()=>useCurrentExecution("member",true));
  await waitFor(()=>expect(result.current).toBe(first));
  const finish=nextLookup();
  act(()=>window.dispatchEvent(new Event("focus")));
  act(()=>window.dispatchEvent(new Event("focurve:authentication-expired")));
  expect(result.current).toBeNull();
  await finish({linked:true,executor_id:first});
  expect(result.current).toBeNull();
});

