import {useLayoutEffect,useRef,useState,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react';
import {ChevronRight} from 'lucide-react';

// label pode ter elementos (nomes de branch destacados); hint é um texto curto à direita, mais apagado.
// Com submenu, o item abre outro menu ao lado (mouse em cima, clique, Enter ou →) em vez de rodar algo.
export type MenuItem={label:ReactNode;icon?:ReactNode;hint?:ReactNode;danger?:boolean;disabled?:boolean;title?:string;run?:()=>void;submenu?:MenuItem[]}|'sep';
export type Menu={x:number;y:number;title:string;items:MenuItem[];anchor:HTMLElement|null};
export type MenuTrigger=MouseEvent|KeyboardEvent;
export const isMenuKey=(event:KeyboardEvent)=>event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10');

export function menuAt(event:MenuTrigger,title:string,items:MenuItem[]):Menu{
  event.preventDefault();
  event.stopPropagation();
  const anchor=event.target instanceof Element?event.target.closest('button,[tabindex]'):null;
  const x='clientX'in event?event.clientX:0,y='clientY'in event?event.clientY:0;
  const bounds=x===0&&y===0?(anchor??event.currentTarget).getBoundingClientRect():null;
  return {x:bounds?.left??x,y:bounds?.bottom??y,title,items,
    anchor:anchor instanceof HTMLElement?anchor:document.activeElement instanceof HTMLElement?document.activeElement:null};
}

const enabled=(el:HTMLElement|null)=>Array.from(el?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)')??[]);
// Setas, Home e End andam pelos itens habilitados de uma lista (menu ou submenu).
function moveFocus(event:KeyboardEvent,el:HTMLElement|null){
  if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return false;
  event.preventDefault();
  const items=enabled(el),current=items.indexOf(document.activeElement as HTMLButtonElement);
  if(!items.length)return true;
  const index=event.key==='Home'?0:event.key==='End'?items.length-1:
    (current+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
  items[index].focus();
  return true;
}

function Items({items,open,onOpen,onRun}:{items:MenuItem[];open?:number|null;onOpen?:(i:number|null,el:HTMLButtonElement|null,focus:boolean)=>void;onRun:(item:Exclude<MenuItem,'sep'>)=>void}){
  return <>{items.map((item,i)=>item==='sep'?<div key={i} className="ctx-sep" role="separator"/>:
    <button key={i} role="menuitem" type="button" tabIndex={-1} className={`ctx-item ${item.danger?'danger':''} ${open===i?'open':''}`}
      disabled={item.disabled} title={item.title} aria-haspopup={item.submenu?'menu':undefined} aria-expanded={item.submenu?open===i:undefined}
      onMouseEnter={e=>onOpen?.(item.submenu&&!item.disabled?i:null,e.currentTarget,false)}
      onKeyDown={e=>{if(item.submenu&&(e.key==='ArrowRight'||e.key==='Enter'||e.key===' ')){e.preventDefault();e.stopPropagation();onOpen?.(i,e.currentTarget,true);}}}
      onClick={e=>{if(item.submenu)onOpen?.(i,e.currentTarget,true);else onRun(item);}}>
      {item.icon}<span className="ctx-label">{item.label}</span>
      {item.hint&&<span className="ctx-hint">{item.hint}</span>}
      {item.submenu&&<ChevronRight size={13} className="ctx-chev"/>}
    </button>)}</>;
}

export function ContextMenu({menu,onClose}:{menu:Menu;onClose:()=>void}){
  const container=useRef<HTMLDivElement>(null),sub=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState<{index:number;rect:DOMRect;focus:boolean}|null>(null);
  const parentItem=useRef<HTMLButtonElement|null>(null);
  useLayoutEffect(()=>{
    const el=container.current!;
    const place=()=>{
      el.style.left=Math.max(8,Math.min(menu.x,window.innerWidth-el.offsetWidth-8))+'px';
      el.style.top=Math.max(8,Math.min(menu.y,window.innerHeight-el.offsetHeight-8))+'px';
    };
    place();
    (enabled(el)[0]??el).focus({preventScroll:true});
    window.addEventListener('resize',place);
    return ()=>{
      window.removeEventListener('resize',place);
      menu.anchor?.focus({preventScroll:true});
    };
  },[menu]);
  // O submenu abre à direita do item; sem espaço, à esquerda do menu.
  useLayoutEffect(()=>{
    const el=sub.current;if(!el||!open)return;
    const {rect}=open,menuRect=container.current!.getBoundingClientRect();
    const right=menuRect.right+2,left=menuRect.left-el.offsetWidth-2;
    el.style.left=(right+el.offsetWidth<=window.innerWidth-8||left<8?Math.min(right,window.innerWidth-el.offsetWidth-8):left)+'px';
    el.style.top=Math.max(8,Math.min(rect.top-6,window.innerHeight-el.offsetHeight-8))+'px';
    if(open.focus)enabled(el)[0]?.focus({preventScroll:true});
  },[open]);

  const item=open?menu.items[open.index]:null;
  const subItems=item&&item!=='sep'?item.submenu:null;
  const run=(target:Exclude<MenuItem,'sep'>)=>{onClose();target.run?.();};
  const openAt=(i:number|null,el:HTMLButtonElement|null,focus:boolean)=>{
    if(i===null||!el){if(!focus)setOpen(null);return;}
    parentItem.current=el;
    setOpen(o=>o&&o.index===i&&!focus?o:{index:i,rect:el.getBoundingClientRect(),focus});
  };
  const closeSub=()=>{setOpen(null);parentItem.current?.focus({preventScroll:true});};

  return <div className="ctx-backdrop" onMouseDown={onClose} onContextMenu={event=>{event.preventDefault();onClose();}}>
    <div className="ctx-menu" ref={container} role="menu" aria-label={menu.title} tabIndex={-1}
      onMouseDown={event=>event.stopPropagation()} onContextMenu={event=>{event.preventDefault();event.stopPropagation();}}
      onKeyDown={event=>{
        event.stopPropagation();
        if(event.key==='Escape'||event.key==='Tab'){
          if(event.key==='Escape')event.preventDefault();
          onClose();
          return;
        }
        moveFocus(event,container.current);
      }}>
      <div className="ctx-title" aria-hidden="true" title={menu.title}>{menu.title}</div>
      <Items items={menu.items} open={open?.index} onOpen={openAt} onRun={run}/>
    </div>
    {subItems&&<div className="ctx-menu ctx-sub" ref={sub} role="menu" tabIndex={-1}
      onMouseDown={event=>event.stopPropagation()} onContextMenu={event=>{event.preventDefault();event.stopPropagation();}}
      onKeyDown={event=>{
        event.stopPropagation();
        if(event.key==='Escape'||event.key==='ArrowLeft'){event.preventDefault();closeSub();return;}
        if(event.key==='Tab'){onClose();return;}
        moveFocus(event,sub.current);
      }}>
      <Items items={subItems} onRun={run}/>
    </div>}
  </div>;
}
