import {render,screen,cleanup} from '@testing-library/react';
import {afterEach,expect,it} from 'vitest';
import ConfirmedRunMetric from './ConfirmedRunMetric';
afterEach(cleanup);
it('unknown is not measured zero',()=>{render(<ConfirmedRunMetric milliseconds={null}/>);expect(screen.getByText('미확인')).toBeInTheDocument();expect(screen.queryByText('0분 0초')).not.toBeInTheDocument();});
it('confirmed zero and positive amounts remain distinct',()=>{const v=render(<ConfirmedRunMetric milliseconds={0}/>);expect(screen.getByText('0분 0초')).toBeInTheDocument();v.rerender(<ConfirmedRunMetric milliseconds={61000}/>);expect(screen.getByText('1분 1초')).toBeInTheDocument();});
it('invalid inputs cannot become duration or confidence',()=>{render(<ConfirmedRunMetric milliseconds={-1}/>);expect(screen.getByText('미확인')).toBeInTheDocument();});
