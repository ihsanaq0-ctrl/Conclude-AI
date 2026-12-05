import { MeetingRecord } from './types';

const DB_NAME = 'conclude_ai_db';
const DB_VERSION = 2;
const MEETINGS_STORE = 'meetings';
const MEDIA_BLOBS_STORE = 'mediaBlobs';
const LEGACY_DEMO_MEETING_ID = 'mtg-q3-api-migration-2026';

interface StoredMeetingEntry extends MeetingRecord {
  _savedAt?: number;
}

export interface StoredMediaBlobEntry {
  meetingId: string;
  blob: Blob;
  mimeType: string;
}

function isBrowserWithIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openMeetingsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isBrowserWithIndexedDB()) {
      reject(new Error('IndexedDB is not available in this environment.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MEETINGS_STORE)) {
        db.createObjectStore(MEETINGS_STORE, { keyPath: 'meetingId' });
      }
      if (!db.objectStoreNames.contains(MEDIA_BLOBS_STORE)) {
        db.createObjectStore(MEDIA_BLOBS_STORE, { keyPath: 'meetingId' });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open IndexedDB.'));
    };
  });
}

export async function getAllMeetings(): Promise<MeetingRecord[]> {
  if (!isBrowserWithIndexedDB()) {
    return [];
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openMeetingsDB();
    return await new Promise<MeetingRecord[]>((resolve, reject) => {
      const tx = db!.transaction(MEETINGS_STORE, 'readonly');
      const store = tx.objectStore(MEETINGS_STORE);
      const req = store.getAll();

      req.onsuccess = () => {
        const rawList = ((req.result || []) as StoredMeetingEntry[]).filter(
          (entry) => entry && entry.meetingId !== LEGACY_DEMO_MEETING_ID
        );

        // Sort newest-first by _savedAt timestamp or date string
        rawList.sort((a, b) => {
          const timeA = a._savedAt ?? new Date(a.date).getTime() ?? 0;
          const timeB = b._savedAt ?? new Date(b.date).getTime() ?? 0;
          return timeB - timeA;
        });

        const cleaned: MeetingRecord[] = rawList.map((entry) => {
          const copy: StoredMeetingEntry = {
            ...entry,
            status: entry.status === 'recorded' ? 'recorded' : 'analyzed',
          };
          delete copy._savedAt;
          return copy;
        });
        resolve(cleaned);
      };

      req.onerror = () => {
        reject(req.error || new Error('Failed to read meetings from IndexedDB.'));
      };
    });
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export async function saveMeeting(meeting: MeetingRecord): Promise<void> {
  if (!isBrowserWithIndexedDB()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openMeetingsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(MEETINGS_STORE, 'readwrite');
      const store = tx.objectStore(MEETINGS_STORE);
      const entryToStore: StoredMeetingEntry = {
        ...meeting,
        status: meeting.status === 'recorded' ? 'recorded' : 'analyzed',
        _savedAt: Date.now(),
      };
      const req = store.put(entryToStore);

      req.onsuccess = () => resolve();
      req.onerror = () =>
        reject(req.error || new Error('Failed to save meeting to IndexedDB.'));
    });
  } finally {
    db?.close();
  }
}

export async function saveMediaBlob(
  meetingId: string,
  blob: Blob,
  mimeType: string
): Promise<void> {
  if (!isBrowserWithIndexedDB()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openMeetingsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(MEDIA_BLOBS_STORE, 'readwrite');
      const store = tx.objectStore(MEDIA_BLOBS_STORE);
      const entry: StoredMediaBlobEntry = {
        meetingId,
        blob,
        mimeType: mimeType || blob.type || 'video/webm',
      };
      const req = store.put(entry);

      req.onsuccess = () => resolve();
      req.onerror = () =>
        reject(req.error || new Error('Failed to save media blob to IndexedDB.'));
    });
  } finally {
    db?.close();
  }
}

export async function getMediaBlob(meetingId: string): Promise<Blob | null> {
  if (!isBrowserWithIndexedDB()) {
    return null;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openMeetingsDB();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db!.transaction(MEDIA_BLOBS_STORE, 'readonly');
      const store = tx.objectStore(MEDIA_BLOBS_STORE);
      const req = store.get(meetingId);

      req.onsuccess = () => {
        const result = req.result as StoredMediaBlobEntry | undefined;
        if (!result || !result.blob) {
          resolve(null);
          return;
        }
        resolve(result.blob);
      };

      req.onerror = () =>
        reject(req.error || new Error('Failed to load media blob from IndexedDB.'));
    });
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function deleteMediaBlob(meetingId: string): Promise<void> {
  if (!isBrowserWithIndexedDB()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openMeetingsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(MEDIA_BLOBS_STORE, 'readwrite');
      const store = tx.objectStore(MEDIA_BLOBS_STORE);
      const req = store.delete(meetingId);

      req.onsuccess = () => resolve();
      req.onerror = () =>
        reject(
          req.error || new Error('Failed to delete media blob from IndexedDB.')
        );
    });
  } finally {
    db?.close();
  }
}

export async function deleteMeeting(meetingId: string): Promise<void> {
  if (!isBrowserWithIndexedDB()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openMeetingsDB();
    await new Promise<void>((resolve, reject) => {
      const storeNames = db!.objectStoreNames.contains(MEDIA_BLOBS_STORE)
        ? [MEETINGS_STORE, MEDIA_BLOBS_STORE]
        : [MEETINGS_STORE];
      const tx = db!.transaction(storeNames, 'readwrite');
      tx.objectStore(MEETINGS_STORE).delete(meetingId);
      if (db!.objectStoreNames.contains(MEDIA_BLOBS_STORE)) {
        tx.objectStore(MEDIA_BLOBS_STORE).delete(meetingId);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error || new Error('Failed to delete meeting from IndexedDB.'));
    });
  } finally {
    db?.close();
  }
}
