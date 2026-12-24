import {useEffect, useLayoutEffect, useRef, useState} from 'react';

export function readWorkspace(key) {
  try { return sessionStorage.getItem('plateora-workspace:'+key); }
  catch { return null; }
}

export function rememberWorkspace(key,value) {
  try {
    if(value) sessionStorage.setItem('plateora-workspace:'+key,value);
    else sessionStorage.removeItem('plateora-workspace:'+key);
  } catch { /* The current workspace is usable when session storage is blocked. */ }
}

function writeRoute(scope, route, replace) {
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({...window.history.state, plateoraRoute:{scope,route}}, '');
}

export function useWorkspaceRoute(scope, initialRoute, {pushInitial = false, onLeave} = {}) {
  const [entry, setEntry] = useState(null);
  const handlers = useRef(null);
  handlers.current = {initialRoute, pushInitial, onLeave};

  useLayoutEffect(() => {
    if (!scope) return;
    const current = window.history.state?.plateoraRoute;
    const {initialRoute, pushInitial} = handlers.current;
    if (current?.scope === scope) setEntry(current);
    else {
      writeRoute(scope, initialRoute, !pushInitial);
      setEntry({scope,route:initialRoute});
    }
    function restore(event) {
      const previous = event.state?.plateoraRoute;
      if (previous?.scope === scope) setEntry(previous);
      else if (handlers.current.onLeave) handlers.current.onLeave();
      else {
        const route = handlers.current.initialRoute;
        writeRoute(scope, route, true);
        setEntry({scope,route});
      }
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [scope]);

  const route = entry && entry.scope === scope ? entry.route : initialRoute;
  function navigate(next, {replace = false} = {}) {
    if (!scope) return;
    const current = window.history.state?.plateoraRoute;
    if (current?.scope === scope && JSON.stringify(current.route) === JSON.stringify(next)) return;
    writeRoute(scope, next, replace);
    setEntry({scope,route:next});
  }
  return [route,navigate];
}

export function useLiveWorkspace(path,onChange,enabled=true) {
  useEffect(()=>{
    if(!enabled)return;
    let pending,connected=false;
    const refresh=()=>{
      if(document.hidden||pending)return;
      pending=setTimeout(()=>{pending=null;if(!document.hidden)onChange();},150);
    };
    const feed=path&&typeof EventSource!=='undefined'?new EventSource(path):null;
    function connect(){connected=true;refresh();}
    function disconnect(){connected=false;}
    feed?.addEventListener('changed',refresh);
    feed?.addEventListener('connected',connect);
    feed?.addEventListener('error',disconnect);
    window.addEventListener('focus',refresh);
    window.addEventListener('online',refresh);
    document.addEventListener('visibilitychange',refresh);
    let ticks=0;
    const timer=setInterval(()=>{
      // Reconcile periodically even when connected, for writes from integrations or other server processes.
      if(!connected||++ticks%6===0)refresh();
    },5000);
    return ()=>{
      feed?.close();
      clearTimeout(pending);
      clearInterval(timer);
      window.removeEventListener('focus',refresh);
      window.removeEventListener('online',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[path,onChange,enabled]);
}
