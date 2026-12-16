/**
 * Offer source interface and validators.
 * @typedef {{amount:number,currency:string}} Price
 * @typedef {{id:string,providerId:string,kind:'flight'|'hotel'|'activity',title:string,price:Price,
 *   url?:string,location?:{name:string,lat?:number,lon?:number},details:object}} Offer
 * @typedef {{id:string,label:string,kinds:Array<'flight'|'hotel'|'activity'>,
 *   search:(request:any, ctx:{signal?:AbortSignal,log?:(msg:string)=>void})=>Promise<Offer[]>}} SearchAdapter
 */

export const OFFER_KINDS = ['flight', 'hotel', 'activity'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Throw a TypeError naming the offending field when the offer is malformed.
 * @param {unknown} offer
 * @returns {Offer}
 */
export function assertOffer(offer) {
  if (!isObj(offer)) throw new TypeError('offer: must be an object');
  if (!isStr(offer.id)) throw new TypeError('offer.id: must be a non-empty string');
  if (!isStr(offer.providerId)) throw new TypeError('offer.providerId: must be a non-empty string');
  if (!OFFER_KINDS.includes(offer.kind)) throw new TypeError(`offer.kind: must be one of ${OFFER_KINDS.join(', ')}`);
  if (!isStr(offer.title)) throw new TypeError('offer.title: must be a non-empty string');
  if (!isObj(offer.price)) throw new TypeError('offer.price: must be an object');
  if (typeof offer.price.amount !== 'number' || !Number.isFinite(offer.price.amount) || offer.price.amount < 0) {
    throw new TypeError('offer.price.amount: must be a number of at least 0');
  }
  if (!isStr(offer.price.currency)) throw new TypeError('offer.price.currency: must be a non-empty string');
  if (offer.url !== undefined && !isStr(offer.url)) throw new TypeError('offer.url: must be a non-empty string when present');
  if (offer.location !== undefined) {
    const l = offer.location;
    if (!isObj(l) || !isStr(l.name)) throw new TypeError('offer.location.name: must be a non-empty string');
    for (const k of ['lat', 'lon']) {
      if (l[k] !== undefined && (typeof l[k] !== 'number' || !Number.isFinite(l[k]))) {
        throw new TypeError(`offer.location.${k}: must be a number when present`);
      }
    }
  }
  if (!isObj(offer.details)) throw new TypeError('offer.details: must be an object');
  return offer;
}

/**
 * Throw a TypeError naming the offending field when the adapter is malformed.
 * @param {unknown} obj
 * @returns {SearchAdapter}
 */
export function assertSearchAdapter(obj) {
  if (!isObj(obj)) throw new TypeError('adapter: must be an object');
  if (!isStr(obj.id)) throw new TypeError('adapter.id: must be a non-empty string');
  if (!isStr(obj.label)) throw new TypeError('adapter.label: must be a non-empty string');
  if (!Array.isArray(obj.kinds) || obj.kinds.length === 0 || !obj.kinds.every((k) => OFFER_KINDS.includes(k))) {
    throw new TypeError(`adapter.kinds: must be a non-empty array of ${OFFER_KINDS.join('|')}`);
  }
  if (typeof obj.search !== 'function') throw new TypeError('adapter.search: must be a function');
  return obj;
}
