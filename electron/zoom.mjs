export function zoomAction(input){
 if(input.type!=='keyDown'||!(input.control||input.meta)||input.alt)return null;
 if(['+','=','Add'].includes(input.key)||input.code==='NumpadAdd')return 'in';
 if(['-','_','Subtract'].includes(input.key)||input.code==='NumpadSubtract')return 'out';
 if(input.key==='0'||input.code==='Numpad0')return 'reset';return null;
}
export function zoomFactor(current,action){if(action==='reset')return 1;return Math.max(0.5,Math.min(2.5,Math.round((current+(action==='in'?0.1:-0.1))*10)/10));}
