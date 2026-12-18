// Cloud and Academy share the same local server. UI preferences are browser-specific.
export const SYNCED_KEYS = ['azlab:cloud:v1', 'azlab:academy:v1'];
const pendingMark = (key: string) => 'azlab:pending:' + key;
const baseMark = (key: string) => 'azlab:base:' + key;
const recoveryMark = (key: string) => 'azlab:recovery:' + key;
const files = ['nube.json','academia.json'];
let remote = false;
const values = new Map<string, string>();
const bases = new Map<string, string | null>();
const queue = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let failed = false;
let conflict = false;
let cacheFailed = false;
let copy = '';
let recovered = false;
const subscribers = new Set<() => void>();
const emit = () => subscribers.forEach(fn => fn());
export function subscribeSave(fn: () => void) {
  subscribers.add(fn);
  return () => { subscribers.delete(fn); };
}
export function saveStatus() {
  if (conflict) return 'conflict';
  if (failed) return 'offline';
  if (!remote) return cacheFailed ? 'full' : 'browser';
  if (copy === 'pending') return 'mirror';
  if (hasPendingRemoteWrites()) return 'saving';
  if (recovered) return 'recovered';
  return copy === 'ready' ? 'mirrored' : 'server';
}
export function mirrorEnabled() { return !!copy; }
export function recoveredData() {
  return SYNCED_KEYS.map(key => getLocal(recoveryMark(key)));
}
function local(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}
function getLocal(key: string): string | null {
  try { return local()?.getItem(key) ?? null; } catch { return null; }
}
function setLocal(key: string, value: string | null) {
  try {
    const ls = local();
    if (!ls) return false;
    if (value === null) ls.removeItem(key);
    else ls.setItem(key, value);
    return true;
  } catch { return false; }
}
export function canPersist() { return remote || local() !== null; }
export function isRemote() { return remote; }
export function hasPendingRemoteWrites() { return remote && (queue.size > 0 || inflight !== null || conflict); }

function cache(key: string, value: string, base: string | null, pending: boolean) {
  // A failed quota write must never mark an older cached value as a new edit.
  if (!setLocal(key, value)) {
    setLocal(pendingMark(key), null);
    cacheFailed = true;
    return;
  }
  setLocal(baseMark(key), base);
  setLocal(pendingMark(key), pending ? '1' : null);
}

// In production, abort startup rather than silently creating a blank cloud if the server is down.
export async function hydrate(requireServer = false): Promise<void> {
  let body: any;
  try {
    const r = await fetch('api/state', {cache: 'no-store', signal: AbortSignal.timeout(10000)});
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('application/json')) throw Error('No storage API');
    body = await r.json();
    if (body?.server !== 'azure-lab' || !body.keys || !body.revs) throw Error('Unexpected storage response');
  } catch (e) {
    if (requireServer) throw e;
    return;
  }
  remote = true;
  copy = body.mirror ?? '';
  for (const key of SYNCED_KEYS) {
    const mine = getLocal(key);
    const theirs = body.keys[key] ?? null;
    const rev = body.revs[key] ?? null;
    if (theirs !== null && (typeof theirs !== 'string' || !rev)) throw Error('Invalid storage response');
    if (theirs !== null) JSON.parse(theirs);
    const pending = !!getLocal(pendingMark(key));
    const base = getLocal(baseMark(key));
    bases.set(key, rev);
    if (mine !== null && mine !== theirs && ((pending && base === rev) || theirs === null)) {
      JSON.parse(mine);
      values.set(key, mine);
      cache(key, mine, rev, true);
      queue.set(key, mine);
    } else if (theirs !== null) {
      if (mine !== null && mine !== theirs && (pending || !base || base === rev)) {
        // Preserve a conflicting or legacy browser-only change before refreshing the cache.
        // If storage is full keep the original value in place. The server stays authoritative.
        if (!setLocal(recoveryMark(key), mine)) throw Error('Export your local copy or free browser storage before loading');
        recovered = true;
      }
      values.set(key, theirs);
      cache(key, theirs, rev, false);
    }
  }
  if (queue.size) schedule(0);
}

export function readKey(key: string) { return values.get(key) ?? getLocal(key); }
export function writeKey(key: string, value: string) {
  if (!remote || !SYNCED_KEYS.includes(key)) {
    if (!setLocal(key, value)) { cacheFailed = true; emit(); }
    return;
  }
  if (values.get(key) === value) return;
  values.set(key, value);
  const base = bases.get(key) ?? null;
  // Other tabs share localStorage, but must never advance this tab's base revision.
  if (conflict || (!cacheFailed && getLocal(baseMark(key)) !== base)) {
    conflict = true;
    emit();
    return;
  }
  cache(key, value, base, true);
  queue.set(key, value);
  schedule(180);
  emit();
}
function schedule(ms: number) {
  if (timer || conflict) return;
  timer = setTimeout(() => { timer = null; void flushRemote(); }, ms);
}
async function sendBatch() {
  for (const key of [...queue.keys()]) {
    if (conflict) break;
    const value = queue.get(key)!;
    try {
      const response = await fetch('api/state/' + encodeURIComponent(key), {
        method: 'PUT',
        headers: {'content-type': 'application/json', 'x-azlab-base': bases.get(key) ?? 'new'},
        body: value, signal: AbortSignal.timeout(12000),
        keepalive: new TextEncoder().encode(value).length < 30 * 1024,
      });
      if (response.status === 409 || response.status === 428) { conflict = true; return; }
      if (!response.ok) throw Error('Save failed ' + response.status);
      const result = await response.json();
      if (!result.rev) throw Error('Missing save acknowledgement');
      const previous = bases.get(key) ?? null;
      bases.set(key, result.rev);
      const current = queue.get(key)!;
      const more = value !== current;
      if (!more) queue.delete(key);
      if (getLocal(baseMark(key)) === previous && getLocal(key) === current) {
        setLocal(baseMark(key), result.rev);
        if (!more) setLocal(pendingMark(key), null);
      }
      copy = result.mirror ?? '';
    } catch (e) {
      if (!failed) console.warn('Local save pending. Retrying.', e);
      failed = true;
      return;
    }
  }
  failed = false;
}
export async function flushRemote(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (inflight) await inflight;
  if (!remote || conflict || !queue.size || inflight) return;
  inflight = sendBatch();
  try { await inflight; } finally {
    inflight = null;
    if (queue.size) schedule(failed ? 5000 : 0);
    emit();
  }
}
export async function retrySave() {
  if (copy === 'pending') {
    for (const key of SYNCED_KEYS) if (values.has(key)) queue.set(key, values.get(key)!);
  }
  await flushRemote();
}
