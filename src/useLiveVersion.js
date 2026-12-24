import {useEffect,useState} from 'react';
export default function useLiveVersion(){const [version,setVersion]=useState(0);useEffect(()=>{const change=()=>setVersion(value=>value+1);window.addEventListener('plateora-data-change',change);return()=>window.removeEventListener('plateora-data-change',change);},[]);return version;}
