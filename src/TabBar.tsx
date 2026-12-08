// Barra de abas (repositórios abertos) da barra superior.
// O que cada aba mostra além do nome vem das Configurações (prefs.tabBar). As abas mudam de ordem
// arrastando para os lados: a aba segue o mouse, as outras abrem espaço, e ao soltar a ordem nova vai
// para o servidor (settings.json). Esc durante o arrasto desfaz. Pelo teclado: Ctrl+Shift+PageUp/PageDown
// ou o menu da aba (ver App.tsx).
import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent as ReactKeyboardEvent,type MouseEvent,type PointerEvent as ReactPointerEvent,type ReactNode} from 'react';
import {LoaderCircle,TriangleAlert,X} from 'lucide-react';
import type {Prefs} from './prefs';
import {t} from './i18n';
import {isMenuKey} from './ContextMenu';

export type Tab={root:string;name:string;label?:string};
export type TabMeta={busy:boolean;changes:number;branch:string|null;conflict:boolean};
export const tabTitle=(tab:Tab)=>tab.label||tab.name;

// Quanto o mouse anda (px) antes de o clique virar arrasto.
const THRESHOLD=5;

type Drag={root:string;startX:number;grab:number;x:number;moved:boolean};

/** Nova ordem: `root` sai de onde está e entra na posição `index` (contada sem ele). */
export function moveTo(order:string[],root:string,index:number){
  const rest=order.filter(r=>r!==root);
  const i=Math.max(0,Math.min(index,rest.length));
  return [...rest.slice(0,i),root,...rest.slice(i)];
}

export function TabBar({tabs,meta,current,options,renaming,onActivate,onClose,onMenu,onReorder,onRename,children}:{
  tabs:Tab[];meta:Record<string,TabMeta>;current:string|null;options:Prefs['tabBar'];renaming:string|null;
  onActivate:(root:string)=>void;onClose:(root:string)=>void;onMenu:(event:MouseEvent|ReactKeyboardEvent,tab:Tab,visible:boolean)=>void;
  onReorder:(roots:string[])=>void;onRename:(root:string,label:string|null)=>void;children?:ReactNode;
}){
  const nav=useRef<HTMLElement>(null);
  const drag=useRef<(Drag&{stop:()=>void})|null>(null);
  const suppressClick=useRef(false);
  // Ordem enquanto arrasta (null = a do workspace) e a aba arrastada, para o estilo. orderRef tem o mesmo
  // valor de order, para os eventos da janela lerem sem esperar o React desenhar.
  const [order,setOrderState]=useState<string[]|null>(null);
  const orderRef=useRef<string[]|null>(null);
  const setOrder=(o:string[]|null)=>{orderRef.current=o;setOrderState(o);};
  const [dragging,setDragging]=useState<string|null>(null);
  const latest=useRef({tabs,onReorder});latest.current={tabs,onReorder};
  const byRoot=new Map(tabs.map(tab=>[tab.root,tab]));
  const list=order?order.map(r=>byRoot.get(r)).filter((tab):tab is Tab=>!!tab):tabs;

  const element=(root:string)=>nav.current?.querySelector<HTMLElement>(`.tab[data-root="${CSS.escape(root)}"]`)??null;
  // A aba arrastada acompanha o mouse: deslocamento entre onde ela está no fluxo e onde o mouse a leva.
  function follow(){
    const d=drag.current,el=d&&element(d.root);
    if(!d||!el||!d.moved)return;
    el.style.transform=`translateX(${d.x-d.grab-el.offsetLeft}px)`;
  }
  function finish(cancel:boolean){
    const d=drag.current;if(!d)return;
    drag.current=null;d.stop();
    if(!d.moved)return;
    // Ao soltar, a aba desliza do mouse para o lugar dela.
    const el=element(d.root);if(el){el.style.transition='transform .16s ease';el.style.transform='';el.addEventListener('transitionend',()=>{el.style.transition='';},{once:true});}
    suppressClick.current=true;setTimeout(()=>{suppressClick.current=false;},0);
    const o=orderRef.current,now=latest.current.tabs.map(tab=>tab.root);
    if(!cancel&&o&&o.length===now.length&&o.some((r,i)=>r!==now[i]))latest.current.onReorder(o);
    setDragging(null);setOrder(null);
  }
  function move(e:PointerEvent){
    const d=drag.current,box=nav.current;if(!d||!box)return;
    const rect=box.getBoundingClientRect();
    d.x=e.clientX-rect.left+box.scrollLeft;
    if(!d.moved){if(Math.abs(e.clientX-d.startX)<THRESHOLD)return;d.moved=true;setDragging(d.root);}
    // Perto das pontas, a barra rola sozinha (quando há mais abas do que cabem).
    if(e.clientX<rect.left+24)box.scrollLeft-=8;else if(e.clientX>rect.right-24)box.scrollLeft+=8;
    const el=element(d.root);if(!el)return;
    // Posição pelo centro da aba arrastada contra o centro das outras (offsetLeft ignora as animações).
    const center=d.x-d.grab+el.offsetWidth/2;
    const cur=orderRef.current??latest.current.tabs.map(tab=>tab.root);
    const index=cur.filter(r=>r!==d.root).filter(r=>{const other=element(r);return !!other&&other.offsetLeft+other.offsetWidth/2<center;}).length;
    const next=moveTo(cur,d.root,index);
    if(!orderRef.current||next.some((r,i)=>r!==cur[i]))setOrder(next);
    follow();
  }
  function down(e:ReactPointerEvent<HTMLDivElement>,root:string){
    if(e.button!==0||renaming===root||drag.current||(e.target as HTMLElement).closest('.tab-close,.tab-rename'))return;
    const box=nav.current!,rect=box.getBoundingClientRect();
    const onMove=(ev:PointerEvent)=>move(ev),onUp=()=>finish(false),onCancel=()=>finish(true);
    const onKey=(ev:KeyboardEvent)=>{if(ev.key==='Escape'&&drag.current?.moved){ev.preventDefault();ev.stopPropagation();finish(true);}};
    const stop=()=>{window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',onUp);window.removeEventListener('pointercancel',onCancel);window.removeEventListener('keydown',onKey,true);};
    drag.current={root,startX:e.clientX,grab:e.clientX-e.currentTarget.getBoundingClientRect().left,x:e.clientX-rect.left+box.scrollLeft,moved:false,stop};
    window.addEventListener('pointermove',onMove);window.addEventListener('pointerup',onUp);window.addEventListener('pointercancel',onCancel);window.addEventListener('keydown',onKey,true);
  }
  // Abas que fecharam ou abriram no meio do arrasto: ele é cancelado.
  const roots=tabs.map(tab=>tab.root).join('\n');
  useEffect(()=>{if(drag.current)finish(true);},[roots]);
  useEffect(()=>()=>{const d=drag.current;drag.current=null;d?.stop();},[]);

  // Animação (FLIP): cada aba que mudou de lugar desliza da posição antiga para a nova.
  const positions=useRef(new Map<string,number>());
  const listKey=list.map(tab=>tab.root).join('\n');
  useLayoutEffect(()=>{
    const box=nav.current;if(!box)return;
    const next=new Map<string,number>();
    for(const el of box.querySelectorAll<HTMLElement>('.tab[data-root]')){
      const root=el.dataset.root!;next.set(root,el.offsetLeft);
      const before=positions.current.get(root);
      if(root===drag.current?.root||before===undefined||before===el.offsetLeft||matchMedia('(prefers-reduced-motion: reduce)').matches)continue;
      el.style.transition='none';el.style.transform=`translateX(${before-el.offsetLeft}px)`;
      void el.offsetWidth;
      el.style.transition='transform .16s ease';el.style.transform='';
      el.addEventListener('transitionend',()=>{el.style.transition='';},{once:true});
    }
    positions.current=next;
    follow();
  },[listKey]);

  return <nav ref={nav} className={`tabs-pill ${dragging?'reordering':''}`} aria-label={t('Repositórios abertos')}>
    {list.map(tab=>{
      const m=meta[tab.root];const on=current===tab.root;const title=tabTitle(tab);
      const branch=options.branch&&m?.branch;const changes=options.changes&&!!m?.changes;
      const tip=`${tab.label?tab.name+'\n':''}${tab.root}${m?.branch?'\n'+t('branch {name}',{name:m.branch}):''}${m?.changes?'\n'+(m.changes===1?t('{n} alteração não commitada',{n:1}):t('{n} alterações não commitadas',{n:m.changes})):''}\n${t('Arraste para os lados para mudar a ordem.')}`;
      return <div key={tab.root} data-root={tab.root} className={`tab ${on?'on':''} ${dragging===tab.root?'dragging':''} ${options.close==='always'?'close-always':''}`}
        onPointerDown={e=>down(e,tab.root)} onClickCapture={e=>{if(suppressClick.current){e.preventDefault();e.stopPropagation();}}}
        onContextMenu={event=>onMenu(event,tab,on)} onKeyDown={event=>{if(isMenuKey(event))onMenu(event,tab,on);}} title={renaming===tab.root?undefined:tip}>
        {renaming===tab.root
          ?<RenameInput tab={tab} onDone={label=>onRename(tab.root,label)}/>
          :<button className="tab-main" aria-haspopup="menu" aria-current={on?'page':undefined} onClick={()=>onActivate(tab.root)} onAuxClick={e=>{if(e.button===1)onClose(tab.root);}}>
            {options.status&&(m?.busy?<LoaderCircle size={13} className="spinning"/>:m?.conflict?<TriangleAlert size={13} className="tab-warn"/>:null)}
            <span className="tab-name">{title}</span>{branch&&<span className="tab-branch">{m!.branch}</span>}{changes&&<span className="tab-dot" aria-label={t('alterações não commitadas')}/>}
          </button>}
        <button className="tab-close" aria-label={t('Fechar {name}',{name:title})} title={t('Fechar aba (botão do meio do mouse também fecha)')} onClick={()=>onClose(tab.root)}><X size={12} strokeWidth={2.4}/></button>
      </div>;
    })}
    {children}
  </nav>;
}

// Nome da aba editado direto na barra: Enter grava, Esc desiste, vazio volta ao nome da pasta.
function RenameInput({tab,onDone}:{tab:Tab;onDone:(label:string|null)=>void}){
  const [value,setValue]=useState(tab.label||tab.name);
  const done=useRef(false);
  const end=(label:string|null)=>{if(done.current)return;done.current=true;onDone(label);};
  return <input className="tab-rename" autoFocus value={value} maxLength={60} spellCheck={false} aria-label={t('Nome da aba')} placeholder={tab.name}
    size={Math.max(6,Math.min(value.length+1,30))}
    onFocus={e=>e.currentTarget.select()} onChange={e=>setValue(e.target.value)}
    onKeyDown={e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();end(value);}else if(e.key==='Escape'){e.preventDefault();end(null);}}}
    onBlur={()=>end(value)}/>;
}
