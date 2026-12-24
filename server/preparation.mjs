export const PREPARATION_MODES=['kitchen','counter','both'];
export function preparationFor(mode,orderType){return mode==='both'?(orderType==='dine-in'?'kitchen':'counter'):mode==='counter'?'counter':'kitchen';}
export function automaticReadyTakeaway(orderType,items){return orderType==='takeaway'&&items.some(item=>(item.preparation_mode??item.preparationMode)==='both')&&items.every(item=>preparationFor(item.preparation_mode??item.preparationMode,orderType)==='counter');}
