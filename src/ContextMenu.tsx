import {useLayoutEffect,useRef,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react';

export type MenuItem={label:string;icon?:ReactNode;danger?:boolean;disabled?:boolean;title?:string;run:()=>void}|'sep';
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

export function ContextMenu({menu,onClose}:{menu:Menu;onClose:()=>void}){
  const container=useRef<HTMLDivElement>(null);
  const controls=()=>Array.from(container.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
  useLayoutEffect(()=>{
    const el=container.current!;
    const place=()=>{
      el.style.left=Math.max(8,Math.min(menu.x,window.innerWidth-el.offsetWidth-8))+'px';
      el.style.top=Math.max(8,Math.min(menu.y,window.innerHeight-el.offsetHeight-8))+'px';
    };
    place();
    (controls()[0]??el).focus({preventScroll:true});
    window.addEventListener('resize',place);
    return ()=>{
      window.removeEventListener('resize',place);
      menu.anchor?.focus({preventScroll:true});
    };
  },[menu]);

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
        if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
        event.preventDefault();
        const items=controls(),current=items.indexOf(document.activeElement as HTMLButtonElement);
        if(!items.length)return;
        const index=event.key==='Home'?0:event.key==='End'?items.length-1:
          (current+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
        items[index].focus();
      }}>
      <div className="ctx-title" aria-hidden="true" title={menu.title}>{menu.title}</div>
      {menu.items.map((item,i)=>item==='sep'?<div key={i} className="ctx-sep" role="separator"/>:
        <button key={i} role="menuitem" type="button" tabIndex={-1} className={`ctx-item ${item.danger?'danger':''}`}
          disabled={item.disabled} title={item.title} onClick={()=>{onClose();item.run();}}>{item.icon}<span>{item.label}</span></button>)}
    </div>
  </div>;
}
