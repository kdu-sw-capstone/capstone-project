import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {AuthComplete} from './AuthFlow';
afterEach(()=>{cleanup();sessionStorage.clear();vi.unstubAllGlobals();});
it('관측된 이메일 완료는 원본 본문과 Web 로그인 두 복귀 링크만 제공한다',()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);sessionStorage.setItem('focurve:verified','1');const {container}=render(<AuthComplete reset={false}/>);expect(screen.getByRole('heading',{name:'이메일 인증이 완료됐어요'})).toBeInTheDocument();expect(screen.getByRole('status')).toHaveTextContent('로그인 후 확장 프로그램을 연결할 수 있어요.');expect(screen.getByRole('link',{name:'로그인'})).toHaveAttribute('href','#login');expect(screen.getByRole('link',{name:'팝업으로'})).toHaveAttribute('href','#login');expect(container.querySelector('.auth-verified-result-body')).toContainElement(screen.getByRole('link',{name:'로그인'}));expect(container.querySelector('.auth-verified-result-body')).not.toContainElement(screen.getByRole('link',{name:'팝업으로'}));expect(fetch).not.toHaveBeenCalled();
});
it('완료 표식이 없거나 유사값이면 결과를 합성하지 않고 재설정 표식도 대신 쓰지 않는다',()=>{
 for(const value of [null,'true','0']){sessionStorage.clear();sessionStorage.setItem('focurve:password-complete','1');if(value!==null)sessionStorage.setItem('focurve:verified',value);const view=render(<AuthComplete reset={false}/>);expect(screen.getByRole('heading',{name:'처리 결과 확인'})).toBeInTheDocument();expect(screen.getByRole('status')).toHaveTextContent('완료한 처리 결과가 없습니다');expect(screen.queryByRole('link',{name:'팝업으로'})).not.toBeInTheDocument();expect(screen.getByRole('link',{name:'로그인으로 이동'})).toHaveAttribute('href','#login');view.unmount();}
});
