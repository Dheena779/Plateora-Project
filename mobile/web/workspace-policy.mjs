export function normalizeWorkspaceUrl(value,{allowLanHttp=false}={}) {
  let url;try{url=new URL(String(value).trim());}catch{throw Error('Enter the complete workspace address supplied by your administrator.');}
  const host=url.hostname.toLowerCase(),parts=host.split('.').map(Number);
  const ipv4=parts.length===4&&parts.every((v,i)=>/^\d{1,3}$/.test(host.split('.')[i])&&v>=0&&v<=255);
  const privateHost=ipv4&&(parts[0]===10||parts[0]===127||parts[0]===192&&parts[1]===168||parts[0]===172&&parts[1]>=16&&parts[1]<=31);
  if(url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.hostname||url.port==='0')throw Error('Use a workspace address only, without a page path, password or query.');
  if(url.protocol!=='https:'&&!(allowLanHttp&&url.protocol==='http:'&&privateHost))throw Error('Use HTTPS. This pilot also accepts a private network address supplied by your administrator.');
  if(host==='0.0.0.0'||host==='[::]'||host==='169.254.169.254')throw Error('This address cannot be used as a workspace.');
  return url.origin;
}
