import AdditionalSettings from "./AdditionalSettings";
import {InstallationSettings} from "./SiteContentSettings";
import {useCurrentExecution} from "./useCurrentExecution";
export default function ReservationPage({sites,owner,browserLinked}:{sites:()=>void;owner?:string;browserLinked?:boolean}){
 const current=useCurrentExecution(owner,browserLinked);
 return <InstallationSettings currentExecutor={current} draftWhileUnbound>{rows=><AdditionalSettings installations={rows} currentExecutor={current} scheduleView onSites={sites}/>}</InstallationSettings>;
}
