// Public per-instance configuration, never credentials or profile state.
(() => {
 const teamOrigin='https://focurve-beta.amazonlightsail.com';
 function config(){
  const c=globalThis.FOCURVE_DEPLOYMENT;
  if(!c||!['STANDALONE_API_1','TEAM_BETA_API_1'].includes(c.contract))throw Error('RELEASE_CONFIG_MISSING');
  let api,web;try{api=new URL(c.api);web=new URL(c.origin);}catch{throw Error('RELEASE_CONFIG_INVALID');}
  const allowedOrigin=c.contract==='TEAM_BETA_API_1'?api.origin===teamOrigin:api.hostname==='localhost';
  if(api.protocol!=='https:'||!allowedOrigin||api.pathname!=='/api/v1'||api.search||api.hash||api.username||api.password||
    web.href!==api.origin+'/'||web.search||web.hash||web.username||web.password)throw Error('RELEASE_CONFIG_INVALID');
  return Object.freeze({server_url:api.href,web_origin:web.origin});
 }
 function assertInput(input){
  const pinned=config();
  if(input?.server_url!==pinned.server_url||input?.web_origin!==pinned.web_origin)throw Error('RELEASE_API_MISMATCH');
  return pinned;
 }
 function stateMatches(state){
  const pinned=config();
  return state?.phase==='UNREGISTERED'&&!state.executor_id||
   state?.server_url===pinned.server_url&&state?.web_origin===pinned.web_origin;
 }
 function browserGuestDeadline(){
  const c=globalThis.FOCURVE_DEPLOYMENT;
  if(c?.contract!=='TEAM_BETA_API_1'||c.accountMode!=='BROWSER'||c.launchId||
     typeof c.browserGuestUntil!=='string')return null;
  try{config();}catch{return null;}
  const deadline=Date.parse(c.browserGuestUntil);
  return Number.isFinite(deadline)?deadline:null;
 }
 globalThis.FocurveDeploymentBinding=Object.freeze({config,assertInput,stateMatches,browserGuestDeadline});
})();
