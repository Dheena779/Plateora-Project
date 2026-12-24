import {useEffect,useState} from 'react';

// Fetch through the application's authenticated API client. A plain <img src>
// cannot send the scoped master-support header, and stale URLs can hide updates.
export default function usePaymentQrImage(api,path,revision) {
  const [result,setResult]=useState({url:'',loading:false,error:''}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true,objectUrl='';const controller=new AbortController();
    setResult({url:'',loading:!!path,error:''});
    if(path)(async()=>{
      try {
        const url=new URL(path,location.origin);
        if(url.origin!==location.origin||url.pathname!=='/api/payment-settings/qr')throw new Error('Invalid restaurant QR image address.');
        const blob=await api(url.pathname+url.search,{responseType:'blob',signal:controller.signal});
        if(!(blob instanceof Blob)||!['image/png','image/jpeg','image/webp'].includes(blob.type))throw new Error('The saved QR image format is invalid.');
        if(!active)return;
        objectUrl=URL.createObjectURL(blob);
        const picture=new Image();picture.src=objectUrl;await picture.decode();
        if(active)setResult({url:objectUrl,loading:false,error:''});
      }catch(error){if(active&&error.name!=='AbortError')setResult({url:'',loading:false,error:error.message||'The saved QR image could not be loaded.'});}
    })();
    return()=>{active=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[api,path,revision,attempt]);
  return {...result,reload:()=>setAttempt(value=>value+1)};
}
