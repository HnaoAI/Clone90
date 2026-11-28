// T57 : « Rechercher le Mac » (téléphone, « Mes fichiers »). La recherche du Mac sur le Wi-Fi ne part plus que sur ce bouton (demande de
// Hicham du 2026-11-28 : « un bouton rechercher l'appareil à distance, pour être sûr que l'on lance l'action ») ; le résultat est affiché :
// Mac trouvé (nom et adresse), ou introuvable avec la cause probable. Ensuite seulement, le mot de passe et la synchronisation.
// Dépend de sync-plan.js (adresses), sync-discovery.js (recherche, diagnostic) et sync-client.js (association gardée).
// INVARIANT (CLAUDE.md règle 5, exception e) : seulement des adresses privées ou .local, en HTTPS ; sans jeton, rien d'autre que /sync/hello ;
//   associé, le jeton n'est envoyé qu'au Mac trouvé pour vérifier que c'est bien le sien (nouvelle adresse gardée seulement s'il l'accepte).
import { discoveryCandidates, normalizeMacAddress, SYNC_ROUTES } from './sync-plan.js';
import { findMac, probeMac, diagnoseAddress } from './sync-discovery.js';
import { readSyncPairing, saveSyncPairing } from './sync-client.js';

/** Causes possibles quand le Mac n'est pas trouvé, dans l'ordre le plus probable. */
export const SEARCH_CAUSES = Object.freeze({
  cert: 'Le certificat du Mac n\'est pas encore installé sur ce téléphone (le plus fréquent la première fois) : suivez « Première fois » ci-dessous.',
  off: 'Le partage est arrêté sur le Mac, ou Clone90 n\'y est pas ouvert : sur le Mac, « Dossiers », « Partager avec le téléphone », interrupteur sur « En marche ».',
  network: 'Le téléphone n\'est pas sur le même Wi-Fi que le Mac (données mobiles, Wi-Fi invité, autre box).',
  firewall: 'Le pare-feu du Mac bloque Clone90 : Réglages Système, Réseau, Coupe-feu, autorisez « node » ou Clone90.',
  sleep: 'Le Mac est en veille ou éteint.',
  chrome: 'Chrome n\'a pas le droit d\'accéder aux appareils du réseau local : acceptez la question de Chrome, ou autorisez-le dans les réglages du site.',
  other: 'Un appareil répond à cette adresse, mais ce n\'est pas Clone90 : vérifiez l\'adresse affichée sur le Mac.',
});

/**
 * Titre et causes probables quand le Mac n'est pas trouvé (pur).
 * @param {'refused'|'silent'|'other'|null} hint résultat de diagnoseAddress sur l'adresse saisie ou connue ; null si aucune adresse n'était connue
 * @param {string|null} [address] adresse essayée
 * @returns {{title: string, causes: string[]}}
 */
export function describeSearchFailure(hint, address = null) {
  const at = address ? ` (${address})` : '';
  if (hint === 'other') return { title: `Mac introuvable${at}.`, causes: [SEARCH_CAUSES.other] };
  if (hint === 'refused') {
    return { title: `Un appareil répond${at}, mais refuse la connexion. Causes probables :`, causes: [SEARCH_CAUSES.cert, SEARCH_CAUSES.off, SEARCH_CAUSES.chrome] };
  }
  if (hint === 'silent') {
    return { title: `Aucune réponse${at}. Causes probables :`, causes: [SEARCH_CAUSES.network, SEARCH_CAUSES.sleep, SEARCH_CAUSES.firewall, SEARCH_CAUSES.off] };
  }
  return { title: 'Mac introuvable sur le Wi-Fi. Causes probables :', causes: [SEARCH_CAUSES.cert, SEARCH_CAUSES.off, SEARCH_CAUSES.network, SEARCH_CAUSES.firewall,
    'Pour une cause plus précise, saisissez l\'adresse affichée sur le Mac et recherchez de nouveau.'] };
}

/**
 * Cherche le Mac : adresse saisie seule si elle est donnée, sinon adresses connues puis balayage du réseau local (findMac). Introuvable :
 * une adresse IP saisie ou connue est réessayée une fois pour deviner la cause (le 1er essai a pu attendre la question de Chrome).
 * Déjà associé et Mac trouvé ailleurs : la nouvelle adresse n'est gardée que si ce Mac accepte le jeton.
 * @param {{address?: string, fetchFn?: typeof fetch, storage?: Storage, onProgress?: Function, find?: typeof findMac, diagnose?: typeof diagnoseAddress}} input
 * @returns {Promise<{status: 'found', mac: {url: string, name: string|null}, paired: boolean}|{status: 'not-found', address: string|null, title: string, causes: string[]}
 *   |{status: 'address', title: string, causes: string[]}>} ne lève jamais
 */
export async function searchMac({ address = '', fetchFn = globalThis.fetch, storage = globalThis.localStorage, onProgress = () => {}, find = findMac,
  diagnose = diagnoseAddress } = {}) {
  const previous = readSyncPairing(storage);
  const candidates = discoveryCandidates({ manual: address, saved: previous?.url, name: previous?.name });
  if (!candidates) return { status: 'address', title: 'Adresse du Mac invalide.', causes: ['Saisissez celle affichée sur le Mac (par exemple 192.168.1.20), ou laissez vide.'] };
  let mac = null;
  try { mac = await find({ ...candidates, fetchFn, onProgress }); } catch { mac = null; }
  if (!mac) {
    const ip = [normalizeMacAddress(address), previous?.url].find((u) => u && !/\.local:/.test(u)) ?? null;
    const hint = ip ? await diagnose(ip, { fetchFn }).catch(() => 'silent') : null;
    if (hint === 'found') mac = await probeMac(ip, { fetchFn }); // répond enfin (question de Chrome acceptée entre-temps)
    if (!mac) return { status: 'not-found', address: ip, ...describeSearchFailure(hint === 'found' ? 'silent' : hint, ip) };
  }
  const token = previous?.token;
  if (!token) return { status: 'found', mac, paired: false };
  if (mac.url === previous.url) return { status: 'found', mac, paired: true };
  let res = null;
  try {
    res = await fetchFn(`${mac.url}${SYNC_ROUTES.manifest}`, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
  } catch { res = null; }
  if (!res?.ok) return { status: 'found', mac, paired: false };
  saveSyncPairing({ ...previous, url: mac.url, name: mac.name ?? previous.name ?? null }, storage);
  return { status: 'found', mac, paired: true };
}
