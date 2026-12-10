import {afterEach,expect,it,vi} from 'vitest';
import {ApiError} from './api';import {readFocusControl} from './cadenceControlApi';
afterEach(()=>vi.unstubAllGlobals());
it('actual state client preserves typed 401 for its current lifecycle consumer',async()=>{const fetcher=vi.fn().mockResolvedValue(new Response('',{status:401}));vi.stubGlobal('fetch',fetcher);await expect(readFocusControl('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')).rejects.toBeInstanceOf(ApiError);expect(fetcher).toHaveBeenCalledTimes(1);});
