// Private worker composition for the account-only package in a regular Chrome profile.
// Public UI messages cannot select a native host, account actor, executor or service.
(() => {
 const config=globalThis.FOCURVE_EXISTING_ACCOUNT_CONFIG;
 if(!config)return;
 const getInstallation=()=>LocalStore.guestContext();
 const source=FocurveAccountObservation.create({...config,getInstallation});
 let caller;
 function account(){
  const actor=__memberIntegration.auth;
  if(!caller)caller=new FocurveAccountAttach.AccountAttachCaller({actor,source,verifyOriginal:source.verifyOriginal});
  return caller;
 }
 const available=()=>Date.now()<Math.min(Date.parse(config.serviceConfig.notAfterUTC),Date.parse(config.nativeConfig.notAfterUTC));
 function storedBinding(){
  const actor=__memberIntegration.auth;
  return actor.serial(async()=>(await actor.store.get())?.account_attach);
 }
 async function expected(begin){
  if(!available())throw Error('INSTALLATION_NOT_READY');
  const installation=await getInstallation(),extension=chrome.runtime.id;
  const binding=await storedBinding();
  if(!begin&&(!binding||binding.cancelled||binding.executor_id!==installation.installation_id||binding.extension_id!==extension))
   throw Error('AUTH_OWNER_MISMATCH');
  return {attempt_id:begin?crypto.randomUUID():binding.attempt_id,executor_id:installation.installation_id,
   extension_id:extension,observation_nonce:crypto.randomUUID().replaceAll('-','')};
 }
 async function state(){
  const auth=await __memberIntegration.auth.status();
  return present(auth);
 }
 const present=auth=>({...auth,local_status:'AUTH_HOLD',server_confirmed_running:false,account_only:true,account_link_available:available()});
 globalThis.FocurveExistingAccount=Object.freeze({
  state,
  async connect(config){FocurveDeploymentBinding.assertInput(config);return present(await account().begin(await expected(true)));},
  async claim(){return present(await account().claim(await expected(false)));},
  async readSites(input){return account().readSites(await expected(false),input);}
 });
})();
