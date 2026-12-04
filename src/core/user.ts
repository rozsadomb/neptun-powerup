import { api } from "./api";
import { installKey } from "./base";
import * as storage from "./storage";

// Who is logged in.
//
// The access token carries no identity whatsoever — its only claims are
// SessionId, WebSessionType, role and the standard timing ones — so the Neptun
// code has to come from the API. `UserInfo` is what the app itself fetches
// right after authenticating, so it is both cheap and expected.
//
// This matters because logging out and back in is an SPA route change: without
// an identity, per-user data stored by one student would be picked up by the
// next one to log in on the same machine.
//
// The code alone is not enough of an identity, though: it is whatever this
// site's own API says it is, and the script also starts on a page that merely
// looks like Neptun. So the key under which a student's data is stored is the
// code AND the install it was said on ("ABC123@neptun.bme.hu/hallgatoi", see
// installKey). A look-alike site claiming the same code gets a different key,
// and with it an empty plan and no watches — and cannot write into the real
// ones. An install's numbered mirrors share the key: the plan made on
// hallgato5.neptun.elte.hu is there on hallgato3.

interface UserInfo {
  neptunCode: string;
}

let cached: { sessionId: string | null; code: string } | null = null;
let inFlight: Promise<string | null> | null = null;

function scoped(code: string): string {
  return `${code}@${installKey()}`;
}

// Per-student data saved before it was tied to the install sits under the bare
// code. Each module names the root it keeps such data in; the first time the
// student is identified on a site, what is found there moves under the scoped
// key. `carry` may adjust the value on the way, or return null to drop it.
//
// The move cannot tell the real Neptun from a look-alike either — the first
// site to name the code gets it. That is the old exposure, once, for data that
// predates this version; a module must not carry anything across that acts
// without the student (the course watcher switches auto-signup off).
type Carry = (value: Record<string, unknown>) => Record<string, unknown> | null;
const perStudentRoots = new Map<string, Carry>();

/** Declares a storage root keyed by student, so pre-existing data is carried over. */
export function perStudentRoot(root: string, carry: Carry = value => value): void {
  perStudentRoots.set(root, carry);
}

function adoptUnscoped(code: string): void {
  const key = scoped(code);
  perStudentRoots.forEach((carry, root) => {
    const old = storage.get<unknown>(root, code);
    if (old === undefined) {
      return;
    }
    const carried = typeof old === "object" && old !== null ? carry(old as Record<string, unknown>) : null;
    if (carried) {
      const mine = storage.get<Record<string, unknown>>(root, key) ?? {};
      storage.set(root, key, { ...carried, ...mine });
    }
    storage.set(root, code, null);
  });
}

function sessionIdOfCurrentToken(): string | null {
  const token = sessionStorage.getItem("access_token");
  if (!token) {
    return null;
  }
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.SessionId === "string" ? payload.SessionId : null;
  } catch {
    return null;
  }
}

/**
 * The key the current student's data is stored under — their Neptun code on
 * this install — or null when it is not known yet. Synchronous, so callers
 * that run on a timer can use it directly; call `ensureUser()` first to make
 * it available.
 */
export function userKey(): string | null {
  if (!cached) {
    return null;
  }
  if (!sessionStorage.getItem("access_token")) {
    return null; // logged out: the previous student's key must not linger
  }
  // A different session means a different login, so the cached code cannot be
  // trusted until it has been re-read.
  return cached.sessionId === sessionIdOfCurrentToken() ? scoped(cached.code) : null;
}

/** Resolves the student's storage key (see userKey), asking the API once per login. */
export function ensureUser(): Promise<string | null> {
  const known = userKey();
  if (known) {
    return Promise.resolve(known);
  }
  if (inFlight) {
    return inFlight;
  }
  inFlight = api<UserInfo>("UserInfo")
    .then(info => {
      const code = info?.neptunCode?.trim().toUpperCase() ?? "";
      if (!code) {
        return null;
      }
      cached = { sessionId: sessionIdOfCurrentToken(), code };
      adoptUnscoped(code);
      return scoped(code);
    })
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Forgets the cached identity (used when the session ends). */
export function forgetUser(): void {
  cached = null;
}
