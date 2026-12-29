import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { GoogleAccountInfo } from '../types';

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

/**
 * Strictly in-memory OAuth access token cache.
 * Never persisted to localStorage, sessionStorage, or IndexedDB.
 */
let cachedAccessToken: string | null = null;
let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;

function ensureFirebaseAuth(): Auth {
  if (firebaseAuth) return firebaseAuth;
  firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  firebaseAuth = getAuth(firebaseApp);
  return firebaseAuth;
}

function toAccountInfo(user: User): GoogleAccountInfo {
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
  };
}

function mapAuthError(error: unknown): Error {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  if (code === 'auth/popup-closed-by-user') {
    return new Error('Google sign-in was cancelled before completing.');
  }
  if (code === 'auth/popup-blocked') {
    return new Error(
      'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.',
    );
  }
  if (code === 'auth/network-request-failed') {
    return new Error(
      'Unable to reach Google Sign-In. Check your internet connection and try again.',
    );
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      'This domain is not authorized for Google Sign-In in the project OAuth settings.',
    );
  }
  if (code === 'auth/cancelled-popup-request') {
    return new Error('A Google sign-in window is already open.');
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error;
  }
  return new Error('Unable to sign in with Google. Please try again.');
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
}

export function initGoogleAuth(
  onSignedIn: (account: GoogleAccountInfo) => void,
  onSignedOut: () => void,
): () => void {
  let auth: Auth;
  try {
    auth = ensureFirebaseAuth();
  } catch {
    onSignedOut();
    return () => {};
  }

  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onSignedIn(toAccountInfo(user));
    } else {
      clearCachedAccessToken();
      onSignedOut();
    }
  });
}

export async function signInWithGoogle(): Promise<{
  account: GoogleAccountInfo;
  accessToken: string;
}> {
  const auth = ensureFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_FILE_SCOPE);
  provider.addScope(DRIVE_APPDATA_SCOPE);
  provider.setCustomParameters({
    prompt: 'select_account consent',
  });

  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken ?? null;

    if (!accessToken) {
      throw new Error(
        'Google Sign-In succeeded, but no Google Drive access token was granted. Reconnect and approve Drive access.',
      );
    }

    cachedAccessToken = accessToken;
    return {
      account: toAccountInfo(result.user),
      accessToken,
    };
  } catch (error) {
    clearCachedAccessToken();
    throw mapAuthError(error);
  }
}

export async function signOutGoogle(): Promise<void> {
  clearCachedAccessToken();
  try {
    const auth = ensureFirebaseAuth();
    await signOut(auth);
  } catch {
    // Token is already cleared in memory even if remote sign-out fails offline.
  }
}
