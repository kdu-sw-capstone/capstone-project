import {afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import MemberApp from './MemberApp';import {clearCsrf} from './api';
const saved={site_id:'1',canonical_host:'youtube.com',display_name:'S0 YouTube',include_subdomains:true,purpose:'GENERAL',access_policy:'ALLOW',version:1,feature_policies:[]};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
async function setup(mode:string){let written=false;const writes:RequestInit[]=[];const listReads:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/auth/csrf'))return reply({csrf_token:'mock-only'});
  if(url.endsWith('/auth/me'))return reply({user_id:'1',display_name:'Isolated Test',providers:['GOOGLE']});
  if(url.endsWith('/extension-installations'))return reply([]);
  if(url.endsWith('/dashboard'))return reply({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
  if(url==='/api/v1/sites'&&init?.method==='POST'){writes.push(init);if(mode==='reject')return reply({error:{code:'VALIDATION_FAILED'}},422);written=true;return reply(mode==='malformed'?{}:saved,201);}
  if(url==='/api/v1/sites/1')return reply(saved);
  if(url.startsWith('/api/v1/sites')){
   listReads.push(url);
   if(written&&mode==='read-error')return reply({error:{code:'FORBIDDEN'}},403);
   if(written&&mode==='pagination'){
    const other={...saved,site_id:'2',canonical_host:'example.org',display_name:'Other'};
    return url==='/api/v1/sites?cursor=next'
     ?reply({items:[saved,other],next_cursor:null,has_more:false})
     :reply({items:[other],next_cursor:'next',has_more:true});
   }
   const items=!written||mode==='empty'||mode==='malformed'?[]:mode==='stale'?[{...saved,version:0}]:mode==='mismatch'?[{...saved,access_policy:'BLOCK'}]:[saved];
   return reply({items,next_cursor:null,has_more:false});
  }return reply({error:{code:'PROVIDER_UNAVAILABLE'}},503);
 }));
 window.history.replaceState(null,'','/?view=sites');render(<MemberApp/>);await screen.findByText('아직 등록한 사이트가 없어요');fireEvent.click(screen.getAllByRole('button',{name:'사이트 추가'})[0]);
 fireEvent.change(screen.getByLabelText('사이트 주소'),{target:{value:'youtube.com'}});fireEvent.change(screen.getByLabelText('사이트 이름',{exact:true}),{target:{value:'S0 YouTube'}});fireEvent.click(screen.getByRole('radio',{name:'일반'}));fireEvent.click(screen.getByRole('button',{name:'저장'}));return {writes,listReads};
}
it.each(['empty','stale','mismatch','malformed'])('%s readback cannot announce success or discard input (HTTP mock)',async mode=>{
 const {writes}=await setup(mode);await screen.findByRole('alert');expect(screen.queryByText(/^설정을 저장했습니다/)).not.toBeInTheDocument();expect(screen.getByLabelText('사이트 주소')).toHaveValue('youtube.com');expect(screen.getByLabelText('사이트 이름',{exact:true})).toHaveValue('S0 YouTube');expect(writes).toHaveLength(1);
});
it('matching readback confirms success (HTTP mock)',async()=>{const {writes}=await setup('match');await screen.findByText(/^설정을 저장했습니다/);expect(screen.queryByLabelText('사이트 주소')).not.toBeInTheDocument();expect(screen.getByText('youtube.com')).toBeInTheDocument();expect(writes).toHaveLength(1);});
it.each(['reject','read-error'])('%s preserves input and sends only one write (HTTP mock)',async mode=>{const {writes}=await setup(mode);await screen.findByRole('alert');expect(screen.queryByText(/^설정을 저장했습니다/)).not.toBeInTheDocument();expect(screen.getByLabelText('사이트 주소')).toHaveValue('youtube.com');expect(writes).toHaveLength(1);});
it('automatically confirms the saved site on a later page and removes duplicate rows (HTTP mock)',async()=>{
 const {writes,listReads}=await setup('pagination');
 await screen.findByText(/^설정을 저장했습니다/);
 expect(listReads).toEqual(['/api/v1/sites','/api/v1/sites','/api/v1/sites?cursor=next']);
 expect(writes).toHaveLength(1);
 expect(screen.getByText('youtube.com')).toBeVisible();
 expect(screen.getByText('example.org')).toBeVisible();
 expect(screen.queryByRole('button',{name:'더 보기'})).not.toBeInTheDocument();
 expect(document.querySelectorAll('.site-list li')).toHaveLength(2);
});
