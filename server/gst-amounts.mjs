export function splitTax(gross, discount, cgstBps, sgstBps, mode='exclusive') {
  const net=gross-discount,rate=cgstBps+sgstBps;
  const taxPaise=rate ? Math.round(net*rate/(mode==='inclusive'?10000+rate:10000)) : 0;
  const cgstPaise=rate ? Math.round(taxPaise*cgstBps/rate) : 0;
  return {taxPaise,cgstPaise,sgstPaise:taxPaise-cgstPaise,taxablePaise:mode==='inclusive'?net-taxPaise:net,totalPaise:mode==='inclusive'?net:net+taxPaise};
}

export function calculateOutletGst(pricePaise, config) {
  const enabled = config?.enabled !== false;
  return splitTax(
    pricePaise, 0,
    enabled ? config?.cgstBps ?? 250 : 0,
    enabled ? config?.sgstBps ?? 250 : 0,
    enabled ? config?.priceMode : "exclusive",
  );
}
