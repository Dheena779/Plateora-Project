import {useEffect,useRef,useState} from 'react';

export default function useSidebar(key='plateora-sidebar-collapsed') {
  const [narrow,setNarrow]=useState(()=>window.matchMedia('(max-width:1100px)').matches);
  const [drawer,setDrawer]=useState(()=>window.matchMedia('(max-width:760px)').matches);
  const [collapsed,setCollapsed]=useState(()=>{try{return localStorage.getItem(key)==='true';}catch{return false;}});
  const [open,setOpen]=useState(false),trigger=useRef(null),railTrigger=useRef(null);
  const visible=narrow?open:!collapsed;
  const focusToggle=()=>requestAnimationFrame(()=>(trigger.current||railTrigger.current)?.focus({preventScroll:true}));
  function close(){if(narrow)setOpen(false);else setCollapsed(true);focusToggle();}
  function toggle(){if(narrow)setOpen(value=>!value);else setCollapsed(value=>!value);focusToggle();}
  useEffect(()=>{try{localStorage.setItem(key,String(collapsed));}catch{}},[key,collapsed]);
  useEffect(()=>{const query=window.matchMedia('(max-width:1100px)'),phone=window.matchMedia('(max-width:760px)'),change=()=>{setNarrow(query.matches);setDrawer(phone.matches);setOpen(false);};query.addEventListener('change',change);phone.addEventListener('change',change);return()=>{query.removeEventListener('change',change);phone.removeEventListener('change',change);};},[]);
  useEffect(()=>{
    if(!narrow||!open)return;
    const closeOnHistory=()=>setOpen(false);
    const escape=event=>{
      if(event.defaultPrevented||event.key!=='Escape'||document.querySelector('[role="dialog"]'))return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown',escape);
    window.addEventListener('popstate',closeOnHistory);
    return()=>{
      document.removeEventListener('keydown',escape);
      window.removeEventListener('popstate',closeOnHistory);
    };
  },[narrow,open]);
  return {visible,narrow,drawer,hidden:drawer&&!visible,compact:!drawer&&!visible,open,collapsed,toggle,close,trigger,railTrigger,afterNavigate:()=>{if(narrow)close();}};
}
