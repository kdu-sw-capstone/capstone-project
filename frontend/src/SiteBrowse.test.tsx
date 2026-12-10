import {afterEach, expect, it, vi} from 'vitest';
import {render,screen,fireEvent,cleanup,within,act,waitFor} from '@testing-library/react';
import MemberApp from './MemberApp';
import {clearCsrf} from './api';
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
it('loads and refreshes every site page automatically while preserving a local draft',async()=>{
 window.history.replaceState(null,'','/?view=sites');
 const site=(id:string,name:string)=>({site_id:id,display_name:name,canonical_host:id+'.example',purpose:'GENERAL',access_policy:'ALLOW',include_subdomains:false,version:1,feature_policies:[]});
 let changed=false,block=false;
 let unblock:()=>void=()=>{};
 const pageReads:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(input:string)=>{
   const url=String(input);
   let body;
   if(url.endsWith('/auth/me'))body={user_id:'1',display_name:'회원',providers:['EMAIL']};
   else if(url.startsWith('/api/v1/sites')){
     pageReads.push(url);
     if(block)await new Promise<void>(resolve=>{unblock=resolve;});
     body=url.includes('cursor=')?{items:[site('2',changed?'Changed':'Second')],next_cursor:null}:{items:[site('1','First')],next_cursor:'next'};
   }else body=[];
   return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
 }));
 render(<MemberApp/>);
 await screen.findByText('Second');
 expect(screen.getByText('First')).toBeVisible();
 expect(pageReads).toEqual(['/api/v1/sites','/api/v1/sites?cursor=next']);
 expect(screen.queryByRole('button',{name:'더 보기'})).not.toBeInTheDocument();
 changed=true;
 fireEvent.focus(window);
 await screen.findByText('Changed');
 expect(screen.getByText('First')).toBeVisible();
 expect(pageReads.slice(-2)).toEqual(['/api/v1/sites','/api/v1/sites?cursor=next']);
 block=true;
 fireEvent.focus(window);
 await waitFor(()=>expect(pageReads.at(-1)).toBe('/api/v1/sites'));
 fireEvent.click(screen.getByRole('button',{name:'2.example 수정'}));
 const field=screen.getByLabelText('사이트 이름',{exact:true});
 fireEvent.change(field,{target:{value:'My draft'}});
 const readCount=pageReads.length;
 await act(async()=>{block=false;unblock();});
 fireEvent.focus(window);
 expect(field).toHaveValue('My draft');
 expect(pageReads.length).toBe(readCount);
});
it("refreshes the complete list when focus returned during the initial request",async()=>{
 window.history.replaceState(null,"","/?view=sites");
 let finishInitial:()=>void=()=>{};
 let reads=0;
 const site=(name:string)=>({site_id:"1",display_name:name,canonical_host:"qa.example",purpose:"GENERAL",access_policy:"ALLOW",include_subdomains:false,version:1,feature_policies:[]});
 vi.stubGlobal("fetch",vi.fn(async(input:string)=>{
  const url=String(input);
  let body;
  if(url.endsWith("/auth/me"))body={user_id:"1",display_name:"QA",providers:["EMAIL"]};
  else if(url==="/api/v1/sites"){
   const initial=++reads===1;
   if(initial)await new Promise<void>(resolve=>{finishInitial=resolve;});
   body={items:[site(initial?"Previous site":"Updated after returning")],next_cursor:null};
  }else body=[];
  return new Response(JSON.stringify(body),{headers:{"Content-Type":"application/json"}});
 }));
 render(<MemberApp/>);
 await waitFor(()=>expect(reads).toBe(1));
 fireEvent.focus(window);
 await act(async()=>{finishInitial();});
 expect(await screen.findByText("Updated after returning")).toBeVisible();
 expect(reads).toBe(2);
});

it('filters and sorts across all site pages without fetching again or changing policy',async()=>{
 window.history.replaceState(null,'','/?view=sites');const calls:string[]=[];
 vi.stubGlobal('fetch',vi.fn(async(input:string)=>{
  const url=String(input);calls.push(url);const site=(id:string,name:string,host:string,purpose:string)=>({site_id:id,display_name:name,canonical_host:host,purpose,access_policy:'RECORD',include_subdomains:true,version:1,feature_policies:[]});
  const body=url.endsWith('/auth/me')?{user_id:'1',display_name:'검증',providers:['EMAIL']}:
   url==='/api/v1/sites'?{items:[site('1','Alpha','alpha.example.com','FOCUS')],next_cursor:'next-page',has_more:true}:
   url==='/api/v1/sites?cursor=next-page'?{items:[site('2','Beta','beta.example.com','DISTRACTION')],next_cursor:null,has_more:false}:[];
  return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
 }));
 render(<MemberApp/>);await screen.findByText('Alpha');const count=calls.length;
 fireEvent.change(screen.getByRole('searchbox',{name:'사이트 검색'}),{target:{value:'beta.example'}});expect(screen.queryByText('Alpha')).not.toBeInTheDocument();expect(screen.getByText('Beta')).toBeInTheDocument();
 fireEvent.click(within(screen.getByRole('group',{name:'사이트 분류 필터'})).getByRole('button',{name:'집중'}));expect(screen.getByText('검색 조건에 맞는 사이트가 없습니다.')).toBeInTheDocument();expect(screen.queryByText(/더 보기로 나머지 사이트/)).not.toBeInTheDocument();expect(calls.length).toBe(count);
 fireEvent.change(screen.getByRole('searchbox',{name:'사이트 검색'}),{target:{value:''}});fireEvent.click(within(screen.getByRole('group',{name:'사이트 분류 필터'})).getByRole('button',{name:'전체'}));fireEvent.change(screen.getByLabelText('사이트 정렬'),{target:{value:'desc'}});
 const rows=document.querySelectorAll('.site-list .site-identity strong');expect([...rows].map(row=>row.textContent)).toEqual(['Beta','Alpha']);expect(calls.length).toBe(count);
});

it.each([true,false])('registration date sorting only uses real created_at evidence: %s',async(dated)=>{window.history.replaceState(null,'','/?view=sites');const calls:string[]=[];vi.stubGlobal('fetch',vi.fn(async(input:string)=>{const url=String(input);calls.push(url);const body=url.endsWith('/auth/me')?{user_id:'1',display_name:'검증',providers:['EMAIL']}:url.endsWith('/extension-installations')?[]:{items:[{site_id:'1',display_name:'Older',canonical_host:'old.invalid',purpose:'FOCUS',access_policy:'ALLOW',feature_policies:[],version:1,...(dated?{created_at:'2026-01-01T00:00:00Z'}:{})},{site_id:'2',display_name:'Newer',canonical_host:'new.invalid',purpose:'FOCUS',access_policy:'ALLOW',feature_policies:[],version:1,...(dated?{created_at:'2026-02-01T00:00:00Z'}:{})}],next_cursor:null,has_more:false};return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});}));render(<MemberApp/>);await screen.findByText('Older');const option=screen.getByRole('option',{name:'최근 등록순'});if(!dated){expect(option).toBeDisabled();return;}expect(option).toBeEnabled();const count=calls.length;fireEvent.change(screen.getByLabelText('사이트 정렬'),{target:{value:'newest'}});expect([...document.querySelectorAll('.site-list .site-identity strong')].map(x=>x.textContent)).toEqual(['Newer','Older']);expect(calls.length).toBe(count);});
