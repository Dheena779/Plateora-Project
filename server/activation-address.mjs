export function activationAddress(value){
 let url;try{url=new URL(value);}catch{return {serverUrl:null,localOnly:false,customerAddress:false};}
 const host=url.hostname.toLowerCase(),localOnly=host==='localhost'||host.endsWith('.localhost')||/^127\./.test(host)||host==='[::1]'||host==='0.0.0.0'||host==='[::]';
 const customerAddress=url.protocol==='https:'&&!localOnly&&!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash;
 return {serverUrl:customerAddress?url.origin:null,localOnly,customerAddress};
}
