import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
  type Unsubscribe,
  type User,
} from "firebase/auth";

export interface AuthSessionUser {
  uid: string;
  email: string | null;
  displayName: string | null;
}

const FIREBASE_CONFIG = {
  apiKey: (process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "").trim(),
  authDomain: (process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "").trim(),
  projectId: (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "").trim(),
  appId: (process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "").trim(),
};

function isPlaceholder(val: string): boolean {
  if (!val) return true;
  const lower = val.toLowerCase();
  return (
    lower.startsWith("your_") ||
    lower.startsWith("your-") ||
    lower.includes("replace-with") ||
    lower === "000000000000"
  );
}

export function isFirebaseConfigured(): boolean {
  return (
    !isPlaceholder(FIREBASE_CONFIG.apiKey) &&
    !isPlaceholder(FIREBASE_CONFIG.authDomain) &&
    !isPlaceholder(FIREBASE_CONFIG.projectId) &&
    !isPlaceholder(FIREBASE_CONFIG.appId)
  );
}

function getFirebaseAppInstance(): FirebaseApp | null {
  if (typeof window === "undefined" || !isFirebaseConfigured()) {
    return null;
  }
  return getApps().length > 0 ? getApp() : initializeApp(FIREBASE_CONFIG);
}

function getFirebaseAuthInstance(): Auth | null {
  const app = getFirebaseAppInstance();
  if (!app) {
    return null;
  }
  return getAuth(app);
}

function toSessionUser(user: User | null): AuthSessionUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
  };
}

export function subscribeAuthState(
  callback: (user: AuthSessionUser | null) => void,
): Unsubscribe {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (firebaseUser) => {
    callback(toSessionUser(firebaseUser));
  });
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<AuthSessionUser> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error(
      "Firebase Authentication is not configured in this environment yet.",
    );
  }
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return toSessionUser(cred.user)!;
}

export async function createAccountWithEmail(
  email: string,
  password: string,
): Promise<AuthSessionUser> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error(
      "Firebase Authentication is not configured in this environment yet.",
    );
  }
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  return toSessionUser(cred.user)!;
}

export async function signInWithGoogle(): Promise<AuthSessionUser> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error(
      "Firebase Authentication is not configured in this environment yet.",
    );
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  return toSessionUser(cred.user)!;
}

export async function signOutUser(): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth) return;
  await signOut(auth);
}

export async function sendPasswordReset(email: string): Promise<void> {
  const auth = getFirebaseAuthInstance();
  if (!auth) {
    throw new Error(
      "Firebase Authentication is not configured in this environment yet.",
    );
  }
  await sendPasswordResetEmail(auth, email.trim());
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  const auth = getFirebaseAuthInstance();
  if (!auth || !auth.currentUser) {
    return null;
  }
  return auth.currentUser.getIdToken(forceRefresh);
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code || "")
      : "";

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password. Please check your credentials and try again.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Switch to Sign in instead.";
    case "auth/weak-password":
      return "Password is too short. Please use at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid work email address.";
    case "auth/too-many-requests":
      return "Too many sign-in attempts. Please wait a few minutes before trying again.";
    case "auth/popup-closed-by-user":
      return "Google sign-in window was closed before completing authentication.";
    case "auth/network-request-failed":
      return "Network error while contacting Firebase Authentication. Check your internet connection.";
    default:
      if (err instanceof Error && err.message.trim()) {
        return err.message.replace(/\u2014|\u2013/g, "-").trim();
      }
      return "Authentication failed. Please try again.";
  }
}
