import {it,expect,vi,afterEach} from 'vitest';import {render,screen,fireEvent,cleanup,within,waitFor} from '@testing-library/react';import MemberApp from './MemberApp';import {clearCsrf} from './api';
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
function install(fail=false){const calls:string[]=[];window.history.replaceState(null,'','/?view=sites');vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{calls.push((init?.method||'GET')+' '+url);if(url.endsWith('/auth/me'))return new Response(JSON.stringify({user_id:'1',display_name:'시각 검증',email:null,providers:['EMAIL']}));if(url.endsWith('/extension-installations'))return new Response('[]');if(url==='/api/v1/sites'){if(fail)return new Response(JSON.stringify({error:{code:'PROVIDER_UNAVAILABLE'}}),{status:503});return new Response(JSON.stringify({items:[{site_id:'1',canonical_host:'example.com',display_name:'Example',purpose:'GENERAL',access_policy:'ALLOW',version:2,include_subdomains:true,feature_policies:[]}],next_cursor:null}));}return new Response('{}',{status:503});}));return calls;}
it('starts at the loaded list, opens an explicit add form and cancels without sending data',async()=>{const calls=install();render(<MemberApp/>);await screen.findByText('Example');expect(screen.queryByLabelText('사이트 주소')).not.toBeInTheDocument();const before=calls.length;fireEvent.click(screen.getByRole('button',{name:'사이트 추가'}));expect(screen.getByLabelText('사이트 주소')).toBeInTheDocument();fireEvent.change(screen.getByLabelText('사이트 이름',{exact:true}),{target:{value:'draft'}});fireEvent.click(screen.getByRole('button',{name:'취소'}));expect(screen.getByText('Example')).toBeInTheDocument();expect(calls.length).toBe(before);});
it('opens loaded values for edit and preserves the purpose-policy contract in real radio controls',async()=>{install();render(<MemberApp/>);await screen.findByText('Example');fireEvent.click(screen.getByRole('button',{name:'example.com 수정'}));expect(screen.getByLabelText('사이트 이름',{exact:true})).toHaveValue('Example');expect(screen.getByRole('radio',{name:'일반'})).toBeChecked();const scope=screen.getByRole('checkbox',{name:'하위 도메인 포함'});expect(scope).toBeChecked();fireEvent.click(scope);fireEvent.click(screen.getByRole('radio',{name:'집중'}));expect(scope).not.toBeChecked();expect(screen.queryByRole('group',{name:'사이트 접근 시'})).not.toBeInTheDocument();fireEvent.click(screen.getByRole('radio',{name:'방해'}));expect(screen.getByRole('radio',{name:'전체 차단'})).toBeChecked();fireEvent.click(screen.getByRole('radio',{name:'허용'}));expect(screen.getByRole('radio',{name:'허용'})).toBeChecked();expect(screen.queryByRole('group',{name:'전체 차단 적용 시점'})).not.toBeInTheDocument();});
it('keeps a failed initial read distinct from a successful empty list',async()=>{install(true);render(<MemberApp/>);await screen.findByText('사이트 목록을 불러오지 못했어요');expect(screen.queryByText('아직 등록한 사이트가 없어요')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'다시 조회'})).toBeEnabled();});
it('filters the loaded scope without writes and opens the content destination without account redirection',async()=>{const calls=install();render(<MemberApp/>);await screen.findByText('Example');const before=calls.length;fireEvent.change(screen.getByRole('searchbox',{name:'사이트 검색'}),{target:{value:'absent'}});expect(screen.getByText('검색 조건에 맞는 사이트가 없습니다.')).toBeInTheDocument();expect(calls.length).toBe(before);fireEvent.click(within(screen.getByRole('navigation',{name:'제한 종류'})).getByRole('button',{name:'내부 기능 제한'}));expect(await screen.findByRole('region',{name:'사이트 콘텐츠 저장 설정'})).toBeVisible();expect(calls.some(call=>call.startsWith('POST ')||call.startsWith('PATCH '))).toBe(false);expect(screen.queryByRole('heading',{name:'설정'})).not.toBeInTheDocument();});

it('loads every page before searching without a load-more button',async()=>{
  window.history.replaceState(null,'','/?view=sites');
  const sites=Array.from({length:301},(_,i)=>({site_id:String(i+1),canonical_host:`site-${i+1}.example.test`,display_name:`Example ${i+1}`,purpose:'GENERAL',access_policy:'ALLOW',version:1,include_subdomains:false,feature_policies:[]}));
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
    if(url.endsWith('/auth/me'))return Response.json({user_id:'1',display_name:'시험',providers:['EMAIL']});
    if(url.endsWith('/extension-installations'))return Response.json([]);
    if(url.startsWith('/api/v1/sites')){
      const after=Number(new URL(url,location.origin).searchParams.get('cursor'));
      const next=after+100;
      return Response.json({items:sites.slice(after,next),next_cursor:next<sites.length?String(next):null});
    }
    return Response.json({});
  }));
  const {container}=render(<MemberApp/>);
  await waitFor(()=>expect(container.querySelector('button[aria-label="site-301.example.test 수정"]')).toBeInTheDocument());
  expect(screen.queryByText('더 보기',{exact:true})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('사이트 검색'),{target:{value:'site-301.example.test'}});
  expect(screen.getByRole('button',{name:'site-301.example.test 수정'})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'site-1.example.test 수정'})).not.toBeInTheDocument();
});
