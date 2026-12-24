/** An explicit private IPv4 origin is required before the hub accepts LAN phone traffic. */
export function resolveLanOrigin(value){
 if(!value)return null;
 let url;try{url=new URL(value);}catch{throw Error('MALAR_LAN_ORIGIN must be one exact private IPv4 HTTP(S) origin.');}
 const parts=url.hostname.split('.'),n=parts.map(Number),privateIp=parts.length===4&&parts.every((p,i)=>/^\d{1,3}$/.test(p)&&n[i]>=0&&n[i]<=255)&&(n[0]===10||n[0]===192&&n[1]===168||n[0]===172&&n[1]>=16&&n[1]<=31);
 if(!privateIp||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||url.port==='0')throw Error('MALAR_LAN_ORIGIN must be one exact private IPv4 HTTP(S) origin, without a path or credentials.');
 return url.origin;
}
