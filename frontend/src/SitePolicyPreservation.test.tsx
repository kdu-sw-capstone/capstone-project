import {afterEach,it,expect,vi} from 'vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import MemberApp from './MemberApp';import {clearCsrf} from './api';
type Feature={feature_code:string;enabled:boolean};
const reply=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json'}});
afterEach(()=>{cleanup();clearCsrf();vi.unstubAllGlobals();window.history.replaceState(null,'','/');});
it.each([
 {mode:'rename-youtube',host:'youtube.com',features:[{feature_code:'YOUTUBE_COMMENTS',enabled:true},{feature_code:'YOUTUBE_AUTOPLAY',enabled:false}]},
 {mode:'rename-instagram',host:'instagram.com',features:[{feature_code:'INSTAGRAM_REELS',enabled:true},{feature_code:'INSTAGRAM_RECOMMENDATIONS',enabled:false}]},
 {mode:'shorts-on',host:'youtube.com',features:[{feature_code:'YOUTUBE_SHORTS',enabled:true},{feature_code:'YOUTUBE_COMMENTS',enabled:true},{feature_code:'YOUTUBE_AUTOPLAY',enabled:false}]},
 {mode:'shorts-off',host:'youtube.com',features:[{feature_code:'YOUTUBE_SHORTS',enabled:false},{feature_code:'YOUTUBE_COMMENTS',enabled:true}]},
 {mode:'typed-false-ack',host:'youtube.com',features:[{feature_code:'YOUTUBE_AUTOPLAY',enabled:false}]},
 {mode:'typed-false-readback',host:'youtube.com',features:[{feature_code:'YOUTUBE_AUTOPLAY',enabled:false}]},
 {mode:'disabled-policy-lost',host:'youtube.com',features:[{feature_code:'YOUTUBE_AUTOPLAY',enabled:false}]},
])('$mode preserves unedited policy entries through PATCH and readback (HTTP mock)',async({mode,host,features})=>{
 const old={site_id:'1',canonical_host:host,display_name:'Existing',include_subdomains:true,purpose:'GENERAL',access_policy:'ALLOW',version:3,feature_policies:features};
 let persisted=old,writes=0,submitted:Feature[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/auth/csrf'))return reply({csrf_token:'synthetic'});
  if(url.endsWith('/auth/me'))return reply({user_id:'1',display_name:'Synthetic',providers:[]});
  if(url.endsWith('/extension-installations'))return reply([]);
  if(url.endsWith('/dashboard'))return reply({current_session:null,recent_sessions:[],recent_access:[],summary:{quality:'NO_DATA'}});
  if(url==='/api/v1/sites/1'&&init?.method==='PATCH'){
   writes++;const body=JSON.parse(String(init.body));submitted=body.feature_policies;
   // Existing Server contract replaces the entire feature array supplied by PATCH.
   persisted={...old,...body,version:4,feature_policies:mode==='disabled-policy-lost'?[]:body.feature_policies};return reply(mode==='typed-false-ack'?{...persisted,feature_policies:submitted.map(f=>({...f,enabled:String(f.enabled)}))}:persisted);
  }
  if(url==='/api/v1/sites')return reply({items:[mode==='typed-false-readback'&&writes?{...persisted,feature_policies:submitted.map(f=>({...f,enabled:String(f.enabled)}))}:persisted],next_cursor:null,has_more:false});
  throw Error('unexpected request '+url);
 }));
 window.history.replaceState(null,'','/?view=sites');render(<MemberApp/>);await screen.findByText('Existing');
 fireEvent.click(screen.getByRole('button',{name:host+' 수정'}));fireEvent.change(screen.getByLabelText('사이트 이름',{exact:true}),{target:{value:'Renamed'}});
 fireEvent.click(screen.getByRole('button',{name:'저장'}));
 if(mode==='disabled-policy-lost'||mode.startsWith('typed-false')){
  await screen.findByRole('alert');expect(screen.queryByText(/^설정을 저장했습니다/)).not.toBeInTheDocument();expect(screen.getByLabelText('사이트 이름',{exact:true})).toHaveValue('Renamed');
 }else{
  await screen.findByText(/^설정을 저장했습니다/);fireEvent.click(screen.getByRole('button',{name:host+' 수정'}));expect(screen.getByLabelText('사이트 이름',{exact:true})).toHaveValue('Renamed');
 }
 expect(submitted).toEqual(features);expect(writes).toBe(1);
 if(mode!=='disabled-policy-lost')expect(persisted.feature_policies).toEqual(features);
});
