import {afterEach,expect,it} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {AuthComplete} from './AuthFlow';
afterEach(()=>{cleanup();sessionStorage.clear();});
it('관측된 비밀번호 변경만 정확한 결과 본문과 실제 로그인 복귀를 표시한다',()=>{
 sessionStorage.setItem('focurve:password-complete','1');render(<AuthComplete reset/>);
 expect(screen.getByRole('heading',{name:'비밀번호를 변경했어요'})).toBeInTheDocument();expect(screen.getByRole('status')).toHaveTextContent('진행 중인 집중의 실제 상태는 별도로 확인합니다.');
 expect(screen.getByRole('link',{name:'다시 로그인'})).toHaveAttribute('href','#login');
});
it('주소만 직접 열어서는 비밀번호 변경이나 실제 집중 상태 성공을 만들지 않는다',()=>{
 render(<AuthComplete reset/>);expect(screen.getByRole('heading',{name:'처리 결과 확인'})).toBeInTheDocument();expect(screen.getByRole('status')).toHaveTextContent('완료한 처리 결과가 없습니다');expect(screen.queryByRole('heading',{name:'비밀번호를 변경했어요'})).not.toBeInTheDocument();
});
it('유사값과 이메일 인증 표식은 비밀번호 완료로 대체하지 않는다',()=>{
 sessionStorage.setItem('focurve:password-complete','true');sessionStorage.setItem('focurve:verified','1');render(<AuthComplete reset/>);expect(screen.getByRole('heading',{name:'처리 결과 확인'})).toBeInTheDocument();
});
it('기존 이메일 인증 완료 표현과 로그인 동선은 유지한다',()=>{
 sessionStorage.setItem('focurve:verified','1');render(<AuthComplete reset={false}/>);expect(screen.getByRole('heading',{name:'이메일 인증이 완료됐어요'})).toBeInTheDocument();expect(screen.getByRole('status')).toHaveTextContent('로그인 후 확장 프로그램을 연결할 수 있어요.');expect(screen.getByRole('link',{name:'로그인'})).toHaveAttribute('href','#login');
});
