import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {Login} from './AuthFlow';
const api=vi.hoisted(()=>({request:vi.fn()}));vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api.request}));
afterEach(()=>{cleanup();api.request.mockReset();});
function setup(done=vi.fn(async()=>{})){
 const view=render(<Login compact starting={()=>{}} done={done} unverified={()=>{}}/>);
 const email=screen.getByLabelText('이메일'),password=screen.getByLabelText('비밀번호');
 fireEvent.change(email,{target:{value:'synthetic@example.invalid'}});fireEvent.change(password,{target:{value:'synthetic-password'}});
 fireEvent.click(screen.getByRole('button',{name:'이메일 로그인'}));return {view,email,password,done};
}
it('정확한 확인중 본문과 비활성 요청 표시를 보여주며 기존 폼은 보존해 감춘다',async()=>{
 let reject!:(e:unknown)=>void;api.request.mockImplementation(()=>new Promise((_r,j)=>{reject=j;}));
 const {email,password,done}=setup();
 expect(screen.getByRole('heading',{name:'로그인 확인 중'})).toBeInTheDocument();
 expect(screen.getByRole('status',{name:'로그인 확인 중'})).toHaveTextContent('로그인 정보를 확인하고 있어요. 잠시만 기다려 주세요.');
 expect(screen.getByRole('button',{name:'요청 중…'})).toBeDisabled();
 expect(screen.queryByRole('textbox',{name:'이메일'})).not.toBeInTheDocument();
 expect(email.closest('form')).toHaveAttribute('hidden');expect(password).toHaveValue('synthetic-password');expect(api.request).toHaveBeenCalledTimes(1);
 await act(async()=>reject(new Error('synthetic failure')));
 expect(await screen.findByRole('alert')).toBeInTheDocument();expect(screen.getByRole('button',{name:'이메일 로그인'})).toBeEnabled();
 expect(screen.queryByRole('heading',{name:'로그인 확인 중'})).not.toBeInTheDocument();expect(password).toHaveValue('synthetic-password');expect(done).not.toHaveBeenCalled();
});
it('로그인 응답 뒤 회원조회 완료까지 확인중을 유지하고 성공 입력을 먼저 정리한다',async()=>{
 let finish!:(v:unknown)=>void,finishDone!:()=>void;api.request.mockImplementation(()=>new Promise(r=>{finish=r;}));
 const done=vi.fn(()=>new Promise<void>(r=>{finishDone=r;}));const {email,password}=setup(done);
 await act(async()=>finish({}));await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
 expect(screen.getByRole('heading',{name:'로그인 확인 중'})).toBeInTheDocument();expect(email).toHaveValue('');expect(password).toHaveValue('');
 await act(async()=>finishDone());expect(screen.queryByRole('heading',{name:'로그인 확인 중'})).not.toBeInTheDocument();
});
it('확인중 퇴역 뒤의 응답은 로그인 완료를 게시하지 않고 원래 폼 입력을 정리한다',async()=>{
 let finish!:(v:unknown)=>void;api.request.mockImplementation(()=>new Promise(r=>{finish=r;}));const {view,password,done}=setup();
 expect(screen.getByRole('heading',{name:'로그인 확인 중'})).toBeInTheDocument();view.unmount();expect(password).toHaveValue('');
 await act(async()=>finish({}));expect(done).not.toHaveBeenCalled();
});
