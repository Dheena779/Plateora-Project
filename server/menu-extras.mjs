export const MAX_MENU_EXTRAS = 20;
export const MAX_EXTRA_PRICE_PAISE = 1000000;

export function extrasTotal(extras = []) {
  return extras.reduce((total, extra) => total + extra.pricePaise, 0);
}

export function extrasKey(extras = []) {
  return JSON.stringify(extras.map(({ id, name, pricePaise }) => [id, name, pricePaise]).sort());
}
