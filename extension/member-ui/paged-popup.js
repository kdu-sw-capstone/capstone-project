/* Presentation only. Never changes controller permission/hidden/disabled state. */
(() => {
 'use strict';if(window.__focurvePagedPopup)return;window.__focurvePagedPopup=true;
 const $=id=>document.getElementById(id),pages=[...document.querySelectorAll('[data-popup-page]')];
 const parent={focus:'focus','focus-info':'focus',controls:'focus',account:'account',connection:'account',recovery:'account',imports:'imports',records:'imports','site-settings':'imports',screen:'screen',messages:'focus'};
 let current='focus';const textStates=new WeakMap(),listStates=new Map();
 function allowed(page){const id={controls:'member-execution-panel',connection:'connection',recovery:'recovery'}[page];return !id||!$(id).hidden;}
 function show(page,focus=true){if(!parent[page]||!allowed(page))return;current=page;for(const node of pages)node.hidden=node.dataset.popupPage!==page;for(const b of document.querySelectorAll('#popup-page-nav [data-popup-go]')){if(b.dataset.popupGo===parent[page])b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}if(focus){const target=pages.find(n=>!n.hidden)?.querySelector('h2,button,a,input,select');if(target){if(!target.matches('button,a,input,select'))target.tabIndex=-1;target.focus();}}}
 function navButton(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',e=>{e.preventDefault();fn();});return b;}
 function textPage(node,limit,maxLines=4){const text=node.textContent;let state=textStates.get(node);if(state?.text===text&&node.firstElementChild?.classList.contains('text-chunk'))return;
  if(!state){const pager=document.createElement('div');pager.className='text-paging';pager.setAttribute('aria-label','안내 페이지');state={pager,index:0};textStates.set(node,state);node.after(pager);}
  const previous=state.text===text?state.index:0;state.text=text;
  // Bound newlines and conservative visual rows as well as codepoints. Hidden
  // pages use a conservative width; no source text/newline is discarded.
  const chars=Array.from(text),chunks=[],font=Number.parseFloat(getComputedStyle(node).fontSize)||13;
  const columns=Math.max(8,Math.floor((node.clientWidth||312)/font)-2);
  let part='',size=0,line=1,column=0;
  for(let n=0;n<chars.length;n++){
   let value=chars[n];if(value==='\r'&&chars[n+1]==='\n')value+=chars[++n];
   const newline=value==='\r'||value==='\n'||value==='\r\n',length=Array.from(value).length;
   const width=value==='\t'?8-column%8:1;
   const nextLine=newline?line+1:column+width>columns?line+1:line;
   if(part&&(size+length>limit||nextLine>maxLines)){chunks.push(part);part='';size=0;line=1;column=0;}
   if(newline){line++;column=0;}else {let step=value==='\t'?8-column%8:1;if(column+step>columns){line++;column=0;step=value==='\t'?8:1;}column+=step;}
   part+=value;size+=length;
  }
  if(part||!chunks.length)chunks.push(part);state.index=Math.min(previous,chunks.length-1);
  node.replaceChildren(...chunks.map(value=>{const span=document.createElement('span');span.className='text-chunk';span.textContent=value;return span;}));
  const counter=document.createElement('span'),prev=navButton('이전',()=>{state.index--;paint();}),next=navButton('다음',()=>{state.index++;paint();});state.pager.replaceChildren(prev,counter,next);
  function paint(){[...node.children].forEach((n,i)=>n.hidden=i!==state.index);counter.textContent=`${state.index+1} / ${chunks.length}`;prev.disabled=state.index===0;next.disabled=state.index===chunks.length-1;state.pager.hidden=chunks.length===1;}
  paint();
 }
 function lists(){for(const id of ['import-items','settings-items']){const area=$(id);let state=listStates.get(id);if(!state){const pager=document.createElement('div');pager.className='list-paging';pager.dataset.listPager=id;pager.hidden=true;pager.setAttribute('aria-label',id==='import-items'?'기록 목록 페이지':'설정 목록 페이지');area.after(pager);state={pager,index:0,rows:[]};listStates.set(id,state);}
   let changed=false;for(const label of [...area.children].filter(n=>n.tagName==='LABEL')){const wrap=document.createElement('div');wrap.className='import-paged-item';wrap.dataset.pagedItem='';label.before(wrap);wrap.append(label);const span=document.createElement('span');span.className='import-label-text';for(const n of [...label.childNodes])if(n.nodeType===Node.TEXT_NODE)span.append(n);label.append(span);textPage(span,40,2);label.after(textStates.get(span).pager);changed=true;}
   const rows=[...area.querySelectorAll(':scope > [data-paged-item]')];if(!changed&&rows.length===state.rows.length&&rows.every((n,i)=>n===state.rows[i]))continue;
   state.rows=rows;state.index=0;const count=Math.max(1,Math.ceil(rows.length/2)),counter=document.createElement('span'),prev=navButton('이전',()=>{state.index--;paint();}),next=navButton('다음',()=>{state.index++;paint();});state.pager.replaceChildren(prev,counter,next);
   function paint(){rows.forEach((n,i)=>n.hidden=Math.floor(i/2)!==state.index);counter.textContent=`${state.index+1} / ${count}`;prev.disabled=state.index===0;next.disabled=state.index===count-1;state.pager.hidden=count===1;}
   paint();
  }}
 function reconcile(){for(const b of document.querySelectorAll('[data-popup-go]'))if(['controls','connection','recovery'].includes(b.dataset.popupGo))b.disabled=!allowed(b.dataset.popupGo);
  if(!allowed(current))show(parent[current]);
  for(const [id,limit] of [['headline',32],['description',120],['policy',120],['member-execution-status',100],['notice',120],['import-notice',120]])textPage($(id),limit,id==='headline'?2:id==='member-execution-status'?3:4);
  lists();const empty=!$('notice').textContent&&!$('import-notice').textContent;if($('popup-message-link').hidden!==empty)$('popup-message-link').hidden=empty;
 }
 document.addEventListener('click',event=>{const target=event.target.closest?.('[data-popup-go]');if(target&&!target.disabled)show(target.dataset.popupGo);});
 const observer=new MutationObserver(reconcile);observer.observe(document.querySelector('main'),{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden']});
 show('focus',false);reconcile();window.addEventListener('pagehide',()=>observer.disconnect(),{once:true});
})();
