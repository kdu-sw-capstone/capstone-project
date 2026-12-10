import {applyUrlCover} from '../integration/always-url-restrictions.mjs';

const {searchParams} = new URL(location.href);
const reason = searchParams.get('reason');
const host = searchParams.get('host');
const origin = globalThis.FOCURVE_DEPLOYMENT?.origin;
if (['adult','keyword'].includes(reason) && /^[a-z0-9.-]{1,253}$/i.test(host ?? '') && origin) {
 const dashboardUrl = new URL('/dashboard',origin);
 if (['http:','https:'].includes(dashboardUrl.protocol)) {
  applyUrlCover(location.href,reason,dashboardUrl.href,host);
 }
}