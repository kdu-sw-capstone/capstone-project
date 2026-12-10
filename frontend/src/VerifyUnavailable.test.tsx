import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {TokenForm} from './AuthFlow';
import {ApiError,request} from './api';
vi.mock('./api',async original=>({...await original<typeof import('./api')>(),request:vi.fn()}));
const api=vi.mocked(request);
afterEach(()=>{cleanup();vi.resetAllMocks();sessionStorage.clear();});
const props={reset:false,token:'synthetic-token',done:vi.fn(),initialEmail:'fixture@example.invalid',verificationRequested:vi.fn()};
it.each([['TOKEN_EXPIRED',410],['USED_TOKEN',409]] as const)('현재 %s만 사용불가 본문으로 연결하고 명시 재요청을 기존 pending으로 전달한다',async(code,status)=>{
 api.mockRejectedValueOnce(new ApiError(code,status));const done=vi.fn(),pending=vi.fn();render(<TokenForm {...props} done={done} verificationRequested={pending}/>);fireEvent.click(screen.getByRole('button',{name:'이메일 인증 완료하기'}));await screen.findByRole('heading',{name:'이 링크를 사용할 수 없어요'});expect(api.mock.calls.map(c=>c[0])).toEqual(['/auth/email/verify']);expect(screen.getByLabelText('이메일')).toHaveValue('fixture@example.invalid');expect(screen.getByRole('link',{name:'팝업으로'})).toHaveAttribute('href','#login');fireEvent.change(screen.getByLabelText('이메일'),{target:{value:'retry@example.invalid'}});api.mockResolvedValueOnce({});fireEvent.click(screen.getByRole('button',{name:'새 인증 메일 요청'}));await waitFor(()=>expect(pending).toHaveBeenCalledWith('retry@example.invalid'));expect(api.mock.calls.filter(c=>c[0]==='/auth/email/verification-requests')).toHaveLength(1);expect(done).not.toHaveBeenCalled();
});
it('일반 오류·잘못된 status/code 조합·통신 미확정은 사용불가로 추정하지 않는다',async()=>{
 for(const error of [new ApiError('TOKEN_EXPIRED',503),new ApiError('USED_TOKEN',410),new ApiError('SERVICE_UNAVAILABLE',503),new TypeError('network fixture')]){api.mockRejectedValueOnce(error);const v=render(<TokenForm {...props}/>);fireEvent.click(screen.getByRole('button',{name:'이메일 인증 완료하기'}));await screen.findByRole('alert');expect(screen.queryByRole('heading',{name:'이 링크를 사용할 수 없어요'})).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'이메일 인증 완료하기'})).toBeInTheDocument();expect(screen.getByRole('link',{name:'인증 메일 다시 받기'})).toHaveAttribute('href','#verification-request');v.unmount();}
});
it('재요청 실패는 이메일 입력을 보존하고 자동 재전송·성공 전이를 만들지 않는다',async()=>{
 api.mockRejectedValueOnce(new ApiError('TOKEN_EXPIRED',410));const pending=vi.fn();render(<TokenForm {...props} verificationRequested={pending}/>);fireEvent.click(screen.getByRole('button',{name:'이메일 인증 완료하기'}));await screen.findByRole('heading',{name:'이 링크를 사용할 수 없어요'});fireEvent.change(screen.getByLabelText('이메일'),{target:{value:'retained@example.invalid'}});api.mockRejectedValueOnce(new ApiError('SERVICE_UNAVAILABLE',503));fireEvent.click(screen.getByRole('button',{name:'새 인증 메일 요청'}));await screen.findByRole('alert');expect(screen.getByLabelText('이메일')).toHaveValue('retained@example.invalid');expect(pending).not.toHaveBeenCalled();expect(api).toHaveBeenCalledTimes(2);expect(screen.getByRole('heading',{name:'이 링크를 사용할 수 없어요'})).toBeInTheDocument();
});
it('이전 token의 늦은 실패는 새 token의 사용불가 본문이나 오류를 만들지 않는다',async()=>{
 let reject!:(e:unknown)=>void;api.mockImplementationOnce(()=>new Promise((_,r)=>{reject=r;}));const done=vi.fn();const v=render(<TokenForm {...props} done={done}/>);fireEvent.click(screen.getByRole('button',{name:'이메일 인증 완료하기'}));v.rerender(<TokenForm {...props} token="next-synthetic-token" done={done}/>);await act(async()=>reject(new ApiError('TOKEN_EXPIRED',410)));expect(screen.queryByRole('alert')).not.toBeInTheDocument();expect(screen.queryByRole('heading',{name:'이 링크를 사용할 수 없어요'})).not.toBeInTheDocument();api.mockResolvedValueOnce({});fireEvent.click(screen.getByRole('button',{name:'이메일 인증 완료하기'}));await waitFor(()=>expect(done).toHaveBeenCalledTimes(1));
});
it('링크 부재는 기존 안내와 명시 이동으로 남고 검증 요청을 보내지 않는다',()=>{
 render(<TokenForm {...props} token=""/>);expect(screen.getByRole('button',{name:'이메일 인증 완료하기'})).toBeDisabled();expect(screen.getByRole('alert')).toHaveTextContent('링크가 없습니다');expect(screen.queryByRole('heading',{name:'이 링크를 사용할 수 없어요'})).not.toBeInTheDocument();expect(api).not.toHaveBeenCalled();
});
