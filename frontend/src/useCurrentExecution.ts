import {useEffect,useState} from "react";
import {browserAccountStatus,connectExecution} from "./executionWake";

export function useCurrentExecution(owner?:string,browserLinked?:boolean){
 const [binding,setBinding]=useState<{owner?:string;executor:string|null}>({owner,executor:null});
 useEffect(()=>{
  let live=true,pending=false;
  setBinding(previous=>previous.owner===owner?previous:{owner,executor:null});
  const confirm=(executor:string|null)=>setBinding(previous=>
   previous.owner===owner&&previous.executor===executor?previous:{owner,executor});
  const refresh=()=>{
   if(!live||pending)return;
   pending=true;
   const lookup=owner
    ? browserAccountStatus(owner).then(connection=>connection===null
       ?connectExecution():connection.linked?connection.executor_id:null)
    : connectExecution();
   void lookup.then(id=>{if(live)confirm(id);},()=>{if(live)confirm(null);})
    .finally(()=>{pending=false;});
  };
  refresh();
  const revoked=()=>{live=false;confirm(null);};
  window.addEventListener("focus",refresh);
  window.addEventListener("focurve:authentication-expired",revoked);
  return()=>{
   live=false;
   window.removeEventListener("focus",refresh);
   window.removeEventListener("focurve:authentication-expired",revoked);
  };
 },[owner,browserLinked]);
 return binding.owner===owner?binding.executor:null;
}
