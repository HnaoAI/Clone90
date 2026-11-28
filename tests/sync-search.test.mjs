// Tests T57 : « Rechercher le Mac » à la demande (js/sync-search.js), QR code du partage (lien, association par code, affichage), cause probable quand il est introuvable (diagnoseAddress de
// js/sync-discovery.js), navigation qui saute les boutons cachés (js/ui/dialog.js). Sans réseau : fetch et horloge factices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchMac, describeSearchFailure, SEARCH_CAUSES } from '../js/sync-search.js';
import { diagnoseAddress, FAST_FAIL_MS } from '../js/sync-discovery.js';
import { saveSyncPairing, readSyncPairing } from '../js/sync-client.js';
import { nextButtonIndex } from '../js/ui/dialog.js';
import { pairingLink, readPairingLink } from '../js/sync-plan.js';
import { CLONE90_SITE_URL } from '../js/config.js';
import { parseHash } from '../js/router.js';
import { pairWithMac } from '../js/sync-client.js';
import { renderSyncSection, SYNC_NAV } from '../js/ui/sync-section.js';
import { createSyncPanel, describeSyncStatus } from '../js/ui/sync-panel.js';

class FakeNode {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.dataset = {}; this.listeners = {}; this.textContent = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...items) { for (const i of items) this.children.push(i); }
  replaceChildren(...items) { this.children = [...items]; }
  addEventListener(t, f) { this.listeners[t] = f; }
}
function fakeDoc() {
  const d = { activeElement: null, listeners: {}, body: new FakeNode('body') };
  d.addEventListener = (t, f) => { d.listeners[t] = f; };
  d.removeEventListener = (t) => { delete d.listeners[t]; };
  d.createTextNode = (s) => ({ text: s });
  d.createElement = (t) => { const n = new FakeNode(t); n.focus = () => { d.activeElement = n; }; n.remove = () => { n.removed = true; }; return n; };
  return d;
}
const walk = (node, out = []) => { out.push(node); for (const c of node.children ?? []) walk(c, out); return out; };

const TOKEN = 'a'.repeat(64);
const MAC = 'https://192.168.1.93:8443';
function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
/** Horloge factice : chaque appel avance de `step` ms. */
const clock = (step) => { let t = 0; return () => { const now = t; t += step; return now; }; };

test('T57 cause probable : échec immédiat -> un appareil répond mais refuse (certificat, partage arrêté, Chrome)', async () => {
  const refused = await diagnoseAddress(MAC, { fetchFn: async () => { throw new TypeError('Failed to fetch'); }, now: clock(10) });
  assert.equal(refused, 'refused');
  const { title, causes } = describeSearchFailure('refused', MAC);
  assert.match(title, /répond \(https:\/\/192\.168\.1\.93:8443\), mais refuse la connexion/);
  assert.deepEqual(causes, [SEARCH_CAUSES.cert, SEARCH_CAUSES.off, SEARCH_CAUSES.chrome]);
});

test('T57 cause probable : aucune réponse (délai dépassé ou échec lent) -> autre Wi-Fi, veille, pare-feu, partage arrêté', async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('abort'))));
  assert.equal(await diagnoseAddress(MAC, { fetchFn: hang, timeoutMs: 20 }), 'silent');
  assert.equal(await diagnoseAddress(MAC, { fetchFn: async () => { throw new TypeError('x'); }, now: clock(FAST_FAIL_MS + 1) }), 'silent');
  const { title, causes } = describeSearchFailure('silent', MAC);
  assert.match(title, /^Aucune réponse/);
  assert.deepEqual(causes, [SEARCH_CAUSES.network, SEARCH_CAUSES.sleep, SEARCH_CAUSES.firewall, SEARCH_CAUSES.off]);
  assert.match(SEARCH_CAUSES.firewall, /Coupe-feu/);
});

test('T57 cause probable : appareil qui n\'est pas Clone90 -> « vérifiez l\'adresse » ; Mac Clone90 -> trouvé ; aucun cookie ni référent', async () => {
  const calls = [];
  assert.equal(await diagnoseAddress(MAC, { fetchFn: async (u, init) => { calls.push(init); return json({ hello: 'routeur' }); } }), 'other');
  assert.equal(await diagnoseAddress(MAC, { fetchFn: async () => json({ app: 'clone90', name: 'mac.local' }) }), 'found');
  assert.equal(calls[0].credentials, 'omit');
  assert.equal(calls[0].referrerPolicy, 'no-referrer');
  assert.deepEqual(describeSearchFailure('other', MAC).causes, [SEARCH_CAUSES.other]);
});

test('T57 cause probable : aucune adresse connue -> toutes les causes, et conseil de saisir l\'adresse du Mac', () => {
  const { title, causes } = describeSearchFailure(null);
  assert.match(title, /Mac introuvable sur le Wi-Fi/);
  for (const c of [SEARCH_CAUSES.cert, SEARCH_CAUSES.off, SEARCH_CAUSES.network, SEARCH_CAUSES.firewall]) assert.ok(causes.includes(c), c);
  assert.match(causes.at(-1), /saisissez l'adresse affichée sur le Mac/);
});

test('T57 « Rechercher le Mac » : trouvé -> nom et adresse ; non associé, rien d\'enregistré et aucun jeton envoyé', async () => {
  const storage = memoryStorage();
  const out = await searchMac({ storage, find: async () => ({ url: MAC, name: 'mac.local' }), fetchFn: async () => assert.fail('pas de requête hors recherche') });
  assert.deepEqual(out, { status: 'found', mac: { url: MAC, name: 'mac.local' }, paired: false });
  assert.equal(readSyncPairing(storage), null);
});

test('T57 « Rechercher le Mac » : adresse saisie -> seule adresse essayée, puis diagnostiquée si elle ne répond pas ; adresse invalide refusée', async () => {
  let searched = null;
  const diagnosed = [];
  const out = await searchMac({ address: '192.168.1.93', storage: memoryStorage(), find: async (c) => { searched = c; return null; },
    diagnose: async (url) => { diagnosed.push(url); return 'refused'; } });
  assert.deepEqual(searched.priority, [MAC]);
  assert.deepEqual(searched.scan, []);
  assert.deepEqual(diagnosed, [MAC]);
  assert.equal(out.status, 'not-found');
  assert.equal(out.address, MAC);
  assert.deepEqual(out.causes, describeSearchFailure('refused', MAC).causes);
  const bad = await searchMac({ address: '8.8.8.8', storage: memoryStorage(), find: async () => assert.fail('pas de recherche') });
  assert.equal(bad.status, 'address');
});

test('T57 « Rechercher le Mac » : rien de connu -> balayage du réseau local, puis causes générales (pas de diagnostic d\'un nom .local)', async () => {
  let searched = null;
  const out = await searchMac({ storage: memoryStorage(), find: async (c) => { searched = c; return null; }, diagnose: async () => assert.fail('aucune adresse IP connue') });
  assert.equal(searched.scan.length, 508);
  assert.equal(out.status, 'not-found');
  assert.equal(out.address, null);
  assert.deepEqual(out, { status: 'not-found', address: null, ...describeSearchFailure(null) });
});

test('T57 « Rechercher le Mac » : la dernière adresse connue répond enfin au diagnostic (question de Chrome acceptée) -> trouvé', async () => {
  const storage = memoryStorage();
  saveSyncPairing({ url: MAC, name: null, token: null, files: {}, lastSync: null }, storage);
  const out = await searchMac({ storage, find: async () => null, diagnose: async () => 'found', fetchFn: async () => json({ app: 'clone90', name: 'mac.local' }) });
  assert.deepEqual(out, { status: 'found', mac: { url: MAC, name: 'mac.local' }, paired: false });
});

test('T57 « Rechercher le Mac » : associé, même adresse -> associé, rien de changé ; recherche qui lève -> introuvable, ne lève jamais', async () => {
  const storage = memoryStorage();
  saveSyncPairing({ url: MAC, name: 'mac.local', token: TOKEN, files: {}, lastSync: 1 }, storage);
  assert.deepEqual(await searchMac({ storage, find: async () => ({ url: MAC, name: 'mac.local' }) }), { status: 'found', mac: { url: MAC, name: 'mac.local' }, paired: true });
  const broken = await searchMac({ storage, find: async () => { throw new Error('x'); }, diagnose: async () => { throw new Error('y'); } });
  assert.equal(broken.status, 'not-found');
  assert.match(broken.title, /^Aucune réponse/);
  assert.equal(readSyncPairing(storage).token, TOKEN);
});

test('T57 boîte : les boutons cachés sont sautés par haut et bas ; aucun bouton visible plus loin -> le focus ne bouge pas', () => {
  const hidden = new Set([1, 2, 3]);
  const skip = (i) => hidden.has(i);
  assert.equal(nextButtonIndex(0, 'down', 5, true, skip), 4);
  assert.equal(nextButtonIndex(4, 'up', 5, true, skip), 0);
  assert.equal(nextButtonIndex(0, 'up', 5, true, skip), 0);
  assert.equal(nextButtonIndex(0, 'down', 3, true, (i) => i > 0), 0);
  assert.equal(nextButtonIndex(1, 'down', 3, true), 2, 'sans boutons cachés : comme avant');
});

// --- T57 : QR code du partage, côté téléphone ---
const CODE = '0123456789abcdef0123456789abcdef';

test('T57 lien du QR code : Clone90 « Mes fichiers » avec adresse et code dans le fragment ; relu et contrôlé (adresse privée, code de 32 hexadécimaux)', () => {
  const link = pairingLink(CLONE90_SITE_URL, 'https://192.168.1.93:8443', CODE);
  assert.equal(link, `https://hnaoai.github.io/Clone90/#/fichiers?mac=192.168.1.93%3A8443&code=${CODE}`);
  const route = parseHash(new URL(link).hash);
  assert.deepEqual(route, { name: 'library', machine: null, link: { mac: '192.168.1.93:8443', code: CODE } });
  assert.deepEqual(readPairingLink(route.link), { url: MAC, code: CODE });
  for (const bad of [{ mac: '8.8.8.8', code: CODE }, { mac: '192.168.1.93', code: '123456' }, { mac: null, code: CODE }, {}]) assert.equal(readPairingLink(bad), null, JSON.stringify(bad));
  assert.equal(pairingLink(CLONE90_SITE_URL, 'http://exemple.com', CODE), null);
  assert.deepEqual(parseHash('#/fichiers?machine=nes'), { name: 'library', machine: 'nes' }, 'sans QR code : comme avant');
});

test('T57 association par le QR code : {code} envoyé au Mac trouvé, sans mot de passe ; code mal formé refusé sans rien envoyer', async () => {
  const calls = [];
  const storage = memoryStorage();
  const fetchFn = async (url, init) => { calls.push({ url, init }); return json({ token: TOKEN }); };
  const out = await pairWithMac({ code: CODE, mac: { url: MAC, name: 'mac.local' }, fetchFn, storage });
  assert.equal(out.ok, true);
  assert.equal(calls[0].url, `${MAC}/sync/pair`);
  assert.deepEqual(JSON.parse(calls[0].init.body), { code: CODE });
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(readSyncPairing(storage).token, TOKEN);
  const bad = await pairWithMac({ code: 'abc', mac: { url: MAC }, fetchFn, storage: memoryStorage() });
  assert.equal(bad.ok, false);
  assert.equal(calls.length, 1);
});

test('T57 « Mes fichiers » ouvert par le QR code : Mac trouvé -> « Associer avec le QR code », sans champ de mot de passe', () => {
  const asked = [];
  const nodes = renderSyncSection({ pairing: null, qr: true, search: { status: 'found', mac: { url: MAC, name: 'mac.local' }, paired: false },
    onPairQr: () => asked.push('qr'), onPair() {}, onSyncNow() {}, onForget() {} }, fakeDoc());
  const all = nodes.flatMap((n) => walk(n));
  assert.equal(all.some((n) => n.dataset?.navId === SYNC_NAV.password), false);
  const button = all.find((n) => n.dataset?.navId === SYNC_NAV.pairQr);
  assert.equal(button.textContent, 'Associer avec le QR code');
  button.listeners.click();
  assert.deepEqual(asked, ['qr']);
});

test('T57 panneau du Mac : en marche, QR code affiché (image SVG du lien) ; arrêté, aucun QR code', () => {
  const link = `https://hnaoai.github.io/Clone90/#/fichiers?mac=192.168.1.93%3A8443&code=${CODE}`;
  const on = { enabled: true, running: true, addresses: [MAC], devices: 0, hasPassword: false, qr: { link, expiresAt: 1 } };
  assert.equal(describeSyncStatus(on).qr, link);
  assert.equal(describeSyncStatus({ ...on, running: false }).qr, null);
  const doc = fakeDoc();
  const panel = createSyncPanel({ initial: on, fetchFn: async () => json(on) }, doc);
  const img = walk(panel.element).find((n) => n.tag === 'img');
  assert.match(img.attrs.src, /^data:image\/svg\+xml,%3Csvg/);
  assert.match(img.attrs.alt, /QR code du partage/);
  assert.match(walk(panel.element).map((n) => n.textContent || n.text || '').join(' '), /Valable 10 minutes, une seule fois/);
});
