import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MailRequest} from './AuthFlow';
const api=vi.hoisted(()=>({request:vi.fn()}));vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:api.request}));
afterEach(()=>{cleanup();api.request.mockReset();});
function send(){fireEvent.change(screen.getByLabelText('이메일'),{target:{value:'synthetic@example.invalid'}});fireEvent.click(screen.getByRole('button',{name:'재설정 메일 요청'}));}
it('접수 결과는 원본 본문을 표시하고 명시적 재요청만 동일 이메일로 한 번 전송한다',async()=>{
 api.request.mockResolvedValue({});render(<MailRequest/>);send();
 expect(await screen.findByRole('heading',{name:'재설정 안내를 요청했어요'})).toBeInTheDocument();
 expect(screen.queryByRole('textbox',{name:'이메일'})).not.toBeInTheDocument();
 expect(screen.getByRole('link',{name:'로그인으로'})).toHaveAttribute('href','#login');
 fireEvent.click(screen.getByText('메일이 도착하지 않나요?'));expect(screen.getByRole('status')).toHaveTextContent('계정이 있다면');expect(screen.getByText(/링크는 30분/)).toBeInTheDocument();
 expect(api.request).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'안내 다시 요청'}));await waitFor(()=>expect(api.request).toHaveBeenCalledTimes(2));expect(api.request).toHaveBeenLastCalledWith('/auth/password/reset-requests','POST',{email:'synthetic@example.invalid'});await screen.findByRole('heading',{name:'재설정 안내를 요청했어요'});
});
it('실패 응답은 접수 화면으로 바뀌지 않고 입력과 기존 오류를 보존한다',async()=>{
 api.request.mockRejectedValue(new Error('synthetic failure'));render(<MailRequest/>);send();expect(await screen.findByRole('alert')).toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'재설정 안내를 요청했어요'})).not.toBeInTheDocument();expect(screen.getByRole('textbox',{name:'이메일'})).toHaveValue('synthetic@example.invalid');expect(api.request).toHaveBeenCalledTimes(1);
});
it('퇴역한 재설정 응답은 새로운 인증메일 화면에 접수 결과를 게시하지 않는다',async()=>{
 let finish!:(v:unknown)=>void;api.request.mockImplementation(()=>new Promise(r=>{finish=r;}));const done=vi.fn();const view=render(<MailRequest/>);send();view.rerender(<MailRequest verification done={done}/>);
 await act(async()=>finish({}));expect(screen.getByRole('heading',{name:'인증 메일 다시 받기'})).toBeInTheDocument();expect(screen.queryByRole('heading',{name:'재설정 안내를 요청했어요'})).not.toBeInTheDocument();expect(done).not.toHaveBeenCalled();
});
