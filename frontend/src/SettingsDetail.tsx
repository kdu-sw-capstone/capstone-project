import {useEffect,useRef,type ReactNode} from "react";
export default function SettingsDetail({title,open,close,children}:{title:string;open:boolean;close:()=>void;children:ReactNode}){
 const heading=useRef<HTMLHeadingElement|null>(null);
 useEffect(()=>{if(open)heading.current?.focus();},[open]);
 return <div className="settings-detail-page" hidden={!open}><button type="button" className="settings-back" onClick={close}>설정으로 돌아가기</button><h3 ref={heading} tabIndex={-1}>{title}</h3>{children}<button type="button" className="settings-detail-cancel" onClick={close}>취소</button></div>;
}
export function SettingsLogoutDialog({open,close,children,action}:{open:boolean;close:()=>void;children:ReactNode;action:ReactNode}){
 const dialog=useRef<HTMLDialogElement|null>(null),previous=useRef<HTMLElement|null>(null);
 useEffect(()=>{const n=dialog.current;if(!n)return;if(open){previous.current=document.activeElement as HTMLElement|null;if(!n.open){if(typeof n.showModal==="function")n.showModal();else n.setAttribute("open","");}n.querySelector<HTMLButtonElement>('footer button:last-child')?.focus();}else if(n.open){if(typeof n.close==="function")n.close();else n.removeAttribute("open");if(previous.current?.isConnected)previous.current.focus();}},[open]);
 return <dialog ref={dialog} className="settings-logout-dialog" aria-labelledby="settings-logout-dialog-title" onCancel={e=>{e.preventDefault();close();}}><h3 id="settings-logout-dialog-title">로그아웃</h3><div className="settings-logout-body">{children}</div><footer>{action}<button type="button" onClick={close}>취소</button></footer></dialog>;
}
