/** @format */

/**
 * Storage abstraction with IndexedDB primary, localStorage fallback, in-memory last resort.
 * Used for persisting favorite trains with support for auto-expiration.
 */

import { SAME_TRAIN_MS } from "./favorites";
import type { AlertTarget } from "./pushAlerts";

export interface FavoriteTrainData {
	highlighted: boolean;
	removeAfter?: string; // ISO timestamp - auto-remove 10 min after departure
	journeyKey: string; // Unique key for train journey
	track?: string; // Track information
	trackChanged?: boolean; // Whether track has changed
	alertTarget?: AlertTarget; // Set when push alerts are wanted for this train
}

type FavoritesMap = Record<string, FavoriteTrainData>;

const DB_NAME = "lahijunat-live";
const DB_VERSION = 1;
const STORE_NAME = "favorites";
const LEGACY_STORAGE_KEY = "highlightedTrains";

// In-memory cache for synchronous reads
let favoritesCache: FavoritesMap = {};
let dbInstance: IDBDatabase | null = null;
let initPromise: Promise<void> | null = null;
let storageType: "indexeddb" | "localstorage" | "memory" = "memory";

/**
 * Drops old favorites at the start. Not right when they expire: a train may have
 * been delayed since, and its row can still correct the time.
 * Does not call initStorage() to avoid recursion.
 */
async function runCleanup(): Promise<void> {
	const limit = Date.now() - SAME_TRAIN_MS;
	const toRemove = Object.entries(favoritesCache).flatMap(
		([trainNumber, { removeAfter }]) =>
			removeAfter && Date.parse(removeAfter) < limit ? trainNumber : [],
	);
	if (toRemove.length === 0) return;

	console.log(`[Storage] Cleaning up ${toRemove.length} expired favorites`);
	for (const trainNumber of toRemove) {
		delete favoritesCache[trainNumber];
		try {
			await persist(trainNumber);
		} catch (error) {
			// Tried again at the next start
			console.warn("[Storage] Failed to remove an expired favorite:", error);
		}
	}
}

/** Writes the favorite as it is in the cache, or its removal, to the disk. */
async function persist(trainNumber: string): Promise<void> {
	if (storageType === "indexeddb") {
		const data = favoritesCache[trainNumber];
		await (data
			? saveToIndexedDB(trainNumber, data)
			: deleteFromIndexedDB(trainNumber));
	} else if (storageType === "localstorage") {
		saveToLocalStorage(favoritesCache);
	}
}

/**
 * Initialize the storage system.
 * Attempts IndexedDB first, falls back to localStorage, then in-memory.
 * Migrates existing localStorage data to IndexedDB.
 */
export async function initStorage(): Promise<void> {
	if (initPromise) {
		return initPromise;
	}

	initPromise = (async () => {
		// Try IndexedDB first
		if (typeof indexedDB !== "undefined") {
			try {
				dbInstance = await openDatabase();
				storageType = "indexeddb";

				// Load existing data into cache
				const data = await loadFromIndexedDB();
				favoritesCache = data;

				// Check for localStorage migration
				await migrateFromLocalStorage();

				// Clean up expired favorites
				await runCleanup();

				console.log("[Storage] Using IndexedDB");
				return;
			} catch (error) {
				console.warn("[Storage] IndexedDB failed, falling back:", error);
			}
		}

		// Fall back to localStorage
		if (typeof localStorage !== "undefined") {
			try {
				const testKey = "__storage_test__";
				localStorage.setItem(testKey, testKey);
				localStorage.removeItem(testKey);
				storageType = "localstorage";

				// Load existing data
				favoritesCache = loadFromLocalStorage();

				// Clean up expired favorites
				await runCleanup();

				console.log("[Storage] Using localStorage");
				return;
			} catch {
				console.warn("[Storage] localStorage not available");
			}
		}

		// Fall back to in-memory
		storageType = "memory";
		favoritesCache = {};
		console.log("[Storage] Using in-memory storage (data will not persist)");
	})();

	return initPromise;
}

/**
 * Open the IndexedDB database.
 */
function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);

		request.onerror = () => {
			reject(request.error);
		};

		request.onsuccess = () => {
			resolve(request.result);
		};

		request.onupgradeneeded = (event) => {
			const db = (event.target as IDBOpenDBRequest).result;

			// Create the favorites object store
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME, { keyPath: "trainNumber" });
			}
		};
	});
}

/**
 * Load all favorites from IndexedDB.
 */
async function loadFromIndexedDB(): Promise<FavoritesMap> {
	if (!dbInstance) return {};

	return new Promise((resolve, reject) => {
		const transaction = dbInstance?.transaction(STORE_NAME, "readonly");
		if (!transaction) {
			resolve({});
			return;
		}
		const store = transaction.objectStore(STORE_NAME);
		const request = store.getAll();

		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const result: FavoritesMap = {};
			for (const item of request.result) {
				result[item.trainNumber] = item;
			}
			resolve(result);
		};
	});
}

/**
 * Waits for the whole transaction: on a full phone a request can succeed and
 * its change still not be stored.
 */
function settleWith(
	transaction: IDBTransaction,
	resolve: () => void,
	reject: (error: unknown) => void,
): void {
	transaction.oncomplete = () => resolve();
	// Also comes after a failed request
	transaction.onabort = () => reject(transaction.error);
}

/**
 * Save a favorite to IndexedDB.
 */
async function saveToIndexedDB(
	trainNumber: string,
	data: FavoriteTrainData,
): Promise<void> {
	if (!dbInstance) return;

	return new Promise((resolve, reject) => {
		const transaction = dbInstance?.transaction(STORE_NAME, "readwrite");
		if (!transaction) {
			resolve();
			return;
		}
		const store = transaction.objectStore(STORE_NAME);
		store.put({ trainNumber, ...data });
		settleWith(transaction, resolve, reject);
	});
}

/**
 * Delete a favorite from IndexedDB.
 */
async function deleteFromIndexedDB(trainNumber: string): Promise<void> {
	if (!dbInstance) return;

	return new Promise((resolve, reject) => {
		const transaction = dbInstance?.transaction(STORE_NAME, "readwrite");
		if (!transaction) {
			resolve();
			return;
		}
		const store = transaction.objectStore(STORE_NAME);
		store.delete(trainNumber);
		settleWith(transaction, resolve, reject);
	});
}

/**
 * Convert a favorite read from localStorage, in the old or current format.
 * Shared by the fallback load and the IndexedDB migration so neither drops
 * a field.
 */
function fromStoredFavorite(key: string, value: object): FavoriteTrainData {
	const oldData = value as {
		highlighted?: boolean;
		removeAfter?: string;
		track?: string;
		trackChanged?: boolean;
		alertTarget?: AlertTarget;
	};
	return {
		highlighted: oldData.highlighted ?? true,
		removeAfter: oldData.removeAfter,
		journeyKey: key,
		track: oldData.track,
		trackChanged: oldData.trackChanged,
		...(oldData.alertTarget && { alertTarget: oldData.alertTarget }),
	};
}

/**
 * Load favorites from localStorage.
 */
function loadFromLocalStorage(): FavoritesMap {
	try {
		const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return {};

		// Convert old format to new format if needed
		const result: FavoritesMap = {};
		for (const [key, value] of Object.entries(parsed)) {
			if (value && typeof value === "object") {
				result[key] = fromStoredFavorite(key, value);
			}
		}
		return result;
	} catch {
		return {};
	}
}

/**
 * Save favorites to localStorage.
 */
function saveToLocalStorage(data: FavoritesMap): void {
	try {
		localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(data));
	} catch {
		// Ignore quota errors in private mode
	}
}

/**
 * Migrate data from localStorage to IndexedDB.
 */
async function migrateFromLocalStorage(): Promise<void> {
	if (storageType !== "indexeddb") return;

	try {
		const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
		if (!raw) return;

		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return;

		// Check if we have any data to migrate
		const keys = Object.keys(parsed);
		if (keys.length === 0) return;

		console.log(
			`[Storage] Migrating ${keys.length} favorites from localStorage`,
		);

		// Migrate each entry
		for (const [trainNumber, value] of Object.entries(parsed)) {
			if (value && typeof value === "object") {
				const newData = fromStoredFavorite(trainNumber, value);

				// Only add if not already in IndexedDB
				if (!favoritesCache[trainNumber]) {
					await saveToIndexedDB(trainNumber, newData);
					favoritesCache[trainNumber] = newData;
				}
			}
		}

		// Clear old localStorage data after successful migration
		localStorage.removeItem(LEGACY_STORAGE_KEY);
		console.log("[Storage] Migration complete, localStorage cleared");
	} catch (error) {
		console.warn("[Storage] Migration failed:", error);
	}
}

/**
 * Get all favorites. Returns a promise for async read.
 */
export async function getFavorites(): Promise<FavoritesMap> {
	await initStorage();
	return { ...favoritesCache };
}

/**
 * Get favorites synchronously from cache.
 * Use this for performance-critical operations like sorting.
 * Note: Call initStorage() early in app lifecycle to ensure cache is populated.
 */
export function getFavoritesSync(): FavoritesMap {
	return { ...favoritesCache };
}

/**
 * Changes a favorite, or removes it when `data` is undefined. The cache changes
 * at once, and back if the disk refuses.
 */
async function changeFavorite(
	trainNumber: string,
	data: FavoriteTrainData | undefined,
): Promise<void> {
	await initStorage();

	const previous = favoritesCache[trainNumber];
	const put = (value: FavoriteTrainData | undefined) => {
		if (value) favoritesCache[trainNumber] = value;
		else delete favoritesCache[trainNumber];
	};
	put(data);
	try {
		await persist(trainNumber);
	} catch (error) {
		// Unless a later change has already replaced this one
		if (favoritesCache[trainNumber] === data) put(previous);
		throw error;
	}

	// Dispatch event for other components to update
	dispatchFavoritesChanged();
}

/**
 * Set a favorite train.
 */
export function setFavorite(
	trainNumber: string,
	data: FavoriteTrainData,
): Promise<void> {
	return changeFavorite(trainNumber, data);
}

/**
 * Remove a favorite train.
 */
export function removeFavorite(trainNumber: string): Promise<void> {
	return changeFavorite(trainNumber, undefined);
}

/**
 * Update a favorite train (partial update).
 */
export async function updateFavorite(
	trainNumber: string,
	updates: Partial<FavoriteTrainData>,
): Promise<void> {
	await initStorage();

	const existing = favoritesCache[trainNumber];
	if (!existing) return;

	const updated = { ...existing, ...updates };
	await setFavorite(trainNumber, updated);
}

/**
 * Check if a train is favorited.
 */
export function isFavorited(trainNumber: string): boolean {
	return !!favoritesCache[trainNumber]?.highlighted;
}

/**
 * Dispatch a custom event when favorites change.
 * Components can listen to this to update their state.
 */
function dispatchFavoritesChanged(): void {
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent("favorites-changed"));
	}
}

/**
 * Get the current storage type being used.
 */
export function getStorageType(): "indexeddb" | "localstorage" | "memory" {
	return storageType;
}
