import {Ig01MediaReservationProvider} from './media-reservation-provider.mjs';
import {Ig01MediaConnection} from '../../content/ig01-media-connection.mjs';
import {MediaPausePlans} from '../../content/media-pause-plans.mjs';
import {InstagramStoriesSession} from '../../content/instagram-stories.mjs';
import {ClaimLedger} from '../../content/claim-ledger.mjs';

// Internal authenticated-root consumer only; not a message receiver or issuer.
// The caller supplies qualified source/store and the shared owned ledger.
export async function startIg01StoriesMedia({core,t,id,original,resources,document,ledger,claim,options={}}={}){
  if(!(core instanceof Ig01MediaReservationProvider)||!(ledger instanceof ClaimLedger)
    ||typeof claim!=='string'||!claim||!document)throw Error('IG01_MEDIA_ROOT_DEPENDENCIES');
  if(original?.feature_id!=='IG-01')throw Error('IG01_MEDIA_ROOT_FEATURE_MISMATCH');
  let session,connection;
  try{
    const initialReceipt=await core.prepareInitial(t,id,original,resources);
    connection=new Ig01MediaConnection(document,{plans:new MediaPausePlans(document),claim,original,initialReceipt,provider:core.provider(t)});
    session=new InstagramStoriesSession(document,{...options,ledger,
      owner_binding_id:original.owner_binding_id,binding_id:original.binding_id,ig01MediaConnection:connection});
    core.bindSession(t,session,document);
    if(!connection.current(session))throw Error('IG01_MEDIA_ROOT_CURRENT_UNCONFIRMED');
    session.start();
    return Object.freeze({session,connection});
  }catch(error){
    core.retire(t);
    // Stop owned listeners only; never turn a failed start into cleanup closure.
    try{session?.stop();}catch{}
    throw error;
  }
}
