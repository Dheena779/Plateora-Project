import React, {useEffect, useLayoutEffect, useId, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {Check, ChevronDown} from "lucide-react";
import "./styled-select.css";

export default function StyledSelect({label, value, options, onChange, menuWidth=240, disabled=false, prefix}) {
  const [open,setOpen]=useState(false), [active,setActive]=useState(0), [position,setPosition]=useState({});
  const button=useRef(null), panel=useRef(null), search=useRef({text:"",at:0}), id=useId();
  const selected=options.find(option=>String(option.value)===String(value));
  function show() {if(disabled)return;setActive(Math.max(0,options.findIndex(option=>String(option.value)===String(value))));setOpen(true);}
  function choose(option) {if(!option||option.disabled)return;onChange(option.value);setOpen(false);button.current?.focus();}
  useLayoutEffect(()=>{
    if(!open)return;
    const locate=()=>{const rect=button.current?.getBoundingClientRect();if(!rect)return;const width=Math.min(Math.max(rect.width,menuWidth),innerWidth-24);const below=innerHeight-rect.bottom;setPosition({left:Math.max(12,Math.min(rect.right-width,innerWidth-width-12)),width,top:below>=180?rect.bottom+8:undefined,bottom:below<180?innerHeight-rect.top+8:undefined,maxHeight:Math.max(100,Math.min(320,below>=180?below-20:rect.top-20))});};
    locate();
    const outside=event=>{if(!button.current?.contains(event.target)&&!panel.current?.contains(event.target))setOpen(false);};
    document.addEventListener("pointerdown",outside);window.addEventListener("resize",locate);window.addEventListener("scroll",locate,true);
    return()=>{document.removeEventListener("pointerdown",outside);window.removeEventListener("resize",locate);window.removeEventListener("scroll",locate,true);};
  },[open,menuWidth]);
  useEffect(()=>{if(open)panel.current?.querySelector(`[data-option-index="${active}"]`)?.scrollIntoView({block:"nearest"});},[active,open]);
  function keys(event) {
    if(event.key==="Escape"){if(open){event.preventDefault();setOpen(false);}return;}
    if(event.key==="Tab"){setOpen(false);return;}
    if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){
      event.preventDefault();if(!open){show();return;}
      setActive(previous=>event.key==="Home"?0:event.key==="End"?options.length-1:(previous+(event.key==="ArrowDown"?1:-1)+options.length)%options.length);return;
    }
    if(open&&(event.key==="Enter"||event.key===" ")){event.preventDefault();choose(options[active]);return;}
    if(event.key.length===1&&!event.ctrlKey&&!event.metaKey&&event.key!==" "){
      const at=Date.now(),text=(at-search.current.at<700?search.current.text:"")+event.key.toLowerCase();search.current={text,at};
      const index=options.findIndex(option=>option.label.toLowerCase().startsWith(text));if(index>=0){event.preventDefault();if(!open)setOpen(true);setActive(index);}
    }
  }
  return <div className="styled-select">
    <select className="styled-select-native" tabIndex={-1} aria-hidden="true" aria-label={label} value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}>{options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>
    <button ref={button} type="button" className={`styled-select-trigger ${open?"is-open":""}`} role="combobox" aria-label={`Choose ${label.toLowerCase()}`} aria-expanded={open} aria-controls={id} aria-haspopup="listbox" aria-activedescendant={open?`${id}-${active}`:undefined} disabled={disabled} onClick={()=>open?setOpen(false):show()} onKeyDown={keys} onBlur={event=>{if(!panel.current?.contains(event.relatedTarget))setOpen(false);}}>{prefix}<span>{selected?.label||"Choose…"}</span><ChevronDown size={14} aria-hidden="true"/></button>
    {open&&createPortal(<div ref={panel} id={id} className="styled-select-menu" role="listbox" aria-label={label} style={position}>{options.map((option,index)=><div key={option.value} id={`${id}-${index}`} role="option" aria-selected={String(option.value)===String(value)} aria-disabled={option.disabled||undefined} data-option-index={index} className={`styled-select-option ${index===active?"is-active":""}`} onPointerMove={()=>setActive(index)} onPointerDown={event=>event.preventDefault()} onClick={()=>choose(option)}>{option.swatch&&<i className="styled-select-swatch" style={{background:option.swatch}}/>}<span>{option.label}</span>{String(option.value)===String(value)&&<Check size={16}/>}</div>)}</div>,document.body)}
  </div>;
}
