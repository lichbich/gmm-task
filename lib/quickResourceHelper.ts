import { database, DB_ROOT_NODE, ref, set, onValue } from './firebase';

export interface CustomQuickLink {
  id: string;
  name: string;
  url: string;
  tool?: string; // 'Figma' | 'Draw.io' | 'Sheet' | 'Doc' | 'AI Studio' | 'Github' | 'Other'
  note?: string;
  createdAt: string;
}

export interface UserQuickResourcesPayload {
  pinnedIds: string[];
  customLinks: CustomQuickLink[];
  updatedAt?: string;
}

const PINNED_STORAGE_KEY_PREFIX = 'saho_pinned_resources_';
const CUSTOM_LINKS_STORAGE_KEY_PREFIX = 'saho_custom_quick_links_';
export const QUICK_RESOURCE_UPDATE_EVENT = 'saho-quick-resources-updated';

export function sanitizeAccountKey(account?: string): string | null {
  if (!account) return null;
  const clean = account.trim().toLowerCase();
  if (!clean || clean === 'guest') return null;
  return clean.replace(/[.#$/\[\]\s]/g, '_');
}

function getStorageAccountKey(account?: string): string {
  return account || 'guest';
}

function syncQuickResourcesToFirebase(account: string | undefined, pinnedIds: string[], customLinks: CustomQuickLink[]) {
  const accKey = sanitizeAccountKey(account);
  if (!accKey) return;
  try {
    const cleanLinks = customLinks.map((l) => {
      const item: CustomQuickLink = {
        id: l.id,
        name: l.name,
        url: l.url,
        createdAt: l.createdAt || new Date().toISOString(),
      };
      if (l.tool) item.tool = l.tool;
      if (l.note) item.note = l.note;
      return item;
    });
    const payload: UserQuickResourcesPayload = {
      pinnedIds: Array.from(new Set(pinnedIds.filter(Boolean))),
      customLinks: cleanLinks,
      updatedAt: new Date().toISOString(),
    };
    set(ref(database, `${DB_ROOT_NODE}/userQuickResources/${accKey}`), payload).catch((err) => {
      console.error('[QuickResources] Failed to sync to Firebase:', err);
    });
  } catch (err) {
    console.error('[QuickResources] Sync setup error:', err);
  }
}

export function getPinnedResourceIds(account?: string): string[] {
  if (typeof window === 'undefined') return [];
  const key = `${PINNED_STORAGE_KEY_PREFIX}${getStorageAccountKey(account)}`;
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function savePinnedResourceIds(
  account: string | undefined,
  ids: string[],
  options?: { skipFirebaseSync?: boolean }
): void {
  if (typeof window === 'undefined') return;
  const key = `${PINNED_STORAGE_KEY_PREFIX}${getStorageAccountKey(account)}`;
  const deduped = Array.from(new Set(ids.filter(Boolean)));
  try {
    localStorage.setItem(key, JSON.stringify(deduped));
    window.dispatchEvent(new CustomEvent(QUICK_RESOURCE_UPDATE_EVENT));
  } catch (e) {
    console.error('Failed to save pinned resources', e);
  }
  if (!options?.skipFirebaseSync) {
    syncQuickResourcesToFirebase(account, deduped, getCustomQuickLinks(account));
  }
}

export function togglePinResourceId(account: string | undefined, resourceId: string): boolean {
  const current = getPinnedResourceIds(account);
  const exists = current.includes(resourceId);
  const next = exists ? current.filter((id) => id !== resourceId) : [...current, resourceId];
  savePinnedResourceIds(account, next);
  return !exists;
}

export function isResourcePinned(account: string | undefined, resourceId: string): boolean {
  const current = getPinnedResourceIds(account);
  return current.includes(resourceId);
}

export function getCustomQuickLinks(account?: string): CustomQuickLink[] {
  if (typeof window === 'undefined') return [];
  const key = `${CUSTOM_LINKS_STORAGE_KEY_PREFIX}${getStorageAccountKey(account)}`;
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomQuickLinks(
  account: string | undefined,
  links: CustomQuickLink[],
  options?: { skipFirebaseSync?: boolean }
): void {
  if (typeof window === 'undefined') return;
  const key = `${CUSTOM_LINKS_STORAGE_KEY_PREFIX}${getStorageAccountKey(account)}`;
  try {
    localStorage.setItem(key, JSON.stringify(links));
    window.dispatchEvent(new CustomEvent(QUICK_RESOURCE_UPDATE_EVENT));
  } catch (e) {
    console.error('Failed to save custom quick links', e);
  }
  if (!options?.skipFirebaseSync) {
    syncQuickResourcesToFirebase(account, getPinnedResourceIds(account), links);
  }
}

export function addCustomQuickLink(
  account: string | undefined,
  link: Omit<CustomQuickLink, 'id' | 'createdAt'>
): CustomQuickLink {
  const current = getCustomQuickLinks(account);
  const newLink: CustomQuickLink = {
    ...link,
    id: 'cql-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
    createdAt: new Date().toISOString(),
  };
  saveCustomQuickLinks(account, [newLink, ...current]);
  return newLink;
}

export function removeCustomQuickLink(account: string | undefined, id: string): void {
  const current = getCustomQuickLinks(account);
  const next = current.filter((l) => l.id !== id);
  saveCustomQuickLinks(account, next);
}

export function updateCustomQuickLink(
  account: string | undefined,
  id: string,
  updates: Partial<CustomQuickLink>
): void {
  const current = getCustomQuickLinks(account);
  const next = current.map((l) => (l.id === id ? { ...l, ...updates } : l));
  saveCustomQuickLinks(account, next);
}

/**
 * Merges incoming quick resources (e.g. from domain migration handoff) into localStorage
 * and optionally pushes the merged result to Firebase.
 */
export function mergeQuickResourcesIntoLocal(
  account: string | undefined,
  incoming: Partial<UserQuickResourcesPayload> | null | undefined,
  options?: { syncToFirebase?: boolean }
): { pinnedCount: number; customCount: number } {
  if (typeof window === 'undefined' || !incoming) {
    return { pinnedCount: 0, customCount: 0 };
  }
  const existingPinned = getPinnedResourceIds(account);
  const existingLinks = getCustomQuickLinks(account);

  const incomingPinned = Array.isArray(incoming.pinnedIds)
    ? incoming.pinnedIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const incomingLinks = Array.isArray(incoming.customLinks)
    ? incoming.customLinks.filter(
        (l): l is CustomQuickLink =>
          Boolean(l && typeof l === 'object' && typeof l.name === 'string' && typeof l.url === 'string')
      )
    : [];

  const mergedPinned = Array.from(new Set([...existingPinned, ...incomingPinned]));
  const linkByKey = new Map<string, CustomQuickLink>();
  existingLinks.forEach((l) => linkByKey.set(l.id || l.url.toLowerCase(), l));
  incomingLinks.forEach((l) => {
    const k = l.id || l.url.toLowerCase();
    const sameUrlExists = Array.from(linkByKey.values()).some(
      (ex) => ex.url.trim().toLowerCase() === l.url.trim().toLowerCase()
    );
    if (!linkByKey.has(k) && !sameUrlExists) {
      linkByKey.set(k, l);
    }
  });
  const mergedLinks = Array.from(linkByKey.values());

  const changed =
    mergedPinned.length !== existingPinned.length ||
    mergedLinks.length !== existingLinks.length;

  if (changed) {
    savePinnedResourceIds(account, mergedPinned, { skipFirebaseSync: true });
    saveCustomQuickLinks(account, mergedLinks, { skipFirebaseSync: true });
  }

  if (options?.syncToFirebase && (mergedPinned.length > 0 || mergedLinks.length > 0)) {
    syncQuickResourcesToFirebase(account, mergedPinned, mergedLinks);
  }

  return { pinnedCount: mergedPinned.length, customCount: mergedLinks.length };
}

/**
 * Subscribes a user's personal Quick Resources to Firebase Realtime Database so pins & custom links
 * persist seamlessly across domains, browsers, and devices.
 */
export function subscribeQuickResourcesFromFirebase(account?: string): () => void {
  if (typeof window === 'undefined') return () => {};
  const accKey = sanitizeAccountKey(account);
  if (!accKey) return () => {};

  const qrRef = ref(database, `${DB_ROOT_NODE}/userQuickResources/${accKey}`);
  let initialCheckDone = false;

  const unsubscribe = onValue(
    qrRef,
    (snapshot) => {
      const localPinned = getPinnedResourceIds(account);
      const localLinks = getCustomQuickLinks(account);

      if (!snapshot.exists()) {
        // First time syncing: if local has legacy items, upload them to Firebase immediately
        if (!initialCheckDone && (localPinned.length > 0 || localLinks.length > 0)) {
          syncQuickResourcesToFirebase(account, localPinned, localLinks);
        }
        initialCheckDone = true;
        return;
      }

      const remote = snapshot.val() as Partial<UserQuickResourcesPayload> | null;
      const remotePinned = Array.isArray(remote?.pinnedIds)
        ? remote!.pinnedIds.filter((x): x is string => typeof x === 'string')
        : [];
      const remoteLinks = Array.isArray(remote?.customLinks)
        ? (remote!.customLinks as CustomQuickLink[]).filter(
            (l) => l && typeof l.name === 'string' && typeof l.url === 'string'
          )
        : [];

      if (!initialCheckDone && (localPinned.length > 0 || localLinks.length > 0)) {
        // On initial connect, merge local-only items with remote so nothing is ever lost
        const mergedPinned = Array.from(new Set([...remotePinned, ...localPinned]));
        const seenIds = new Set(remoteLinks.map((l) => l.id));
        const seenUrls = new Set(remoteLinks.map((l) => l.url.trim().toLowerCase()));
        const extraLocalLinks = localLinks.filter(
          (l) => !seenIds.has(l.id) && !seenUrls.has(l.url.trim().toLowerCase())
        );
        const mergedLinks = [...remoteLinks, ...extraLocalLinks];

        savePinnedResourceIds(account, mergedPinned, { skipFirebaseSync: true });
        saveCustomQuickLinks(account, mergedLinks, { skipFirebaseSync: true });

        if (
          mergedPinned.length !== remotePinned.length ||
          mergedLinks.length !== remoteLinks.length
        ) {
          syncQuickResourcesToFirebase(account, mergedPinned, mergedLinks);
        }
      } else {
        // Subsequent realtime updates from Firebase (e.g. from another tab/device)
        savePinnedResourceIds(account, remotePinned, { skipFirebaseSync: true });
        saveCustomQuickLinks(account, remoteLinks, { skipFirebaseSync: true });
      }
      initialCheckDone = true;
    },
    (err) => {
      console.error('[QuickResources] Firebase listener error:', err);
    }
  );

  return () => unsubscribe();
}

export function normalizeUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}
