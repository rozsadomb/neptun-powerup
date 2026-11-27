// Where the student app is mounted, and whether this is Neptun at all.
//
// Do not assume a path. Measured across 23 Hungarian institutions running the
// new interface (22 surveyed, NJE confirmed from a user's log), the app root is
// one of at least seven different things:
//
//   /hallgato      (12×)   /hallgato_ng   (5×)   /hallgatoi   (1×, BME only)
//   /hallgato2_uj  (1×)    /Hallgato_NG   (1×)   /ujhallgato  (1×)
//   /momehw, /bhfhw        (SDA-hosted: no "hallgato" in the path at all)
//
// BME's "/hallgatoi" — the one this script was built against — is the odd one
// out. Anything hard-coded to it works on exactly one university.
//
// So the mount point comes from the document itself: Angular writes it into
// <base href>. Routes are then matched relative to that root ("/login",
// "/subjects/registration"), which is identical everywhere.

function fromBaseTag(): string | null {
  const href = document.querySelector("base")?.getAttribute("href");
  if (!href) {
    return null;
  }
  try {
    // Trailing slash stripped so the root concatenates cleanly: "" for a
    // site-root install, "/hallgato_ng" otherwise.
    const path = new URL(href, location.origin).pathname.replace(/\/+$/, "");
    // A path that begins with "//" is not a path once something is appended:
    // "//host/api/..." is a request to another machine, and ours carry the
    // access token. Such a base ("/.//host/") is not Neptun's; ignore it.
    return path.startsWith("//") ? null : path;
  } catch {
    return null;
  }
}

// Every install measured mounts the app under a single path segment, so when
// the base tag is missing that first segment is the best available guess.
function fromFirstSegment(): string {
  const segment = location.pathname.split("/")[1];
  return segment ? `/${segment}` : "";
}

function detect(): string {
  const declared = fromBaseTag();
  return declared !== null ? declared : fromFirstSegment();
}

/** The app's mount path, e.g. "" or "/hallgato_ng". */
export const APP_BASE: string = detect();

/** The API root, under the app's own mount path. */
export const API_BASE = `${APP_BASE}/api/`;

/**
 * Which Neptun install this is: the machine plus the app's mount path, e.g.
 * "neptun.bme.hu/hallgatoi".
 *
 * The userscript's storage is one blob shared by every page the script runs
 * on, and the script starts on anything that looks like Neptun — including a
 * page built to look like it, whose "API" can claim any Neptun code. So what
 * belongs to one student or one install (watches, exam plan, stored logins,
 * the last page) is stored under this key, where another site cannot read or
 * rewrite it. The path is part of it because one machine can host several
 * institutions (host.sdakft.hu/momehw and /bhfhw).
 */
export function siteKey(): string {
  return (location.host + APP_BASE).toLowerCase();
}

/**
 * True for a route inside the app ("/exams/overview"): one leading slash and
 * nothing that a browser would read as another machine ("//host", "/\\host").
 * Stored routes are checked with this before they are navigated to.
 */
export function isSafeAppPath(path: unknown): path is string {
  return typeof path === "string" && /^\/(?![/\\])/.test(path) && !/[\u0000-\u001f]/.test(path);
}

/**
 * True when this document is the Neptun student app.
 *
 * Checked against the HTML the server sends, before Angular boots: every one
 * of the 23 installs surveyed serves <app-root> and the title "Neptun Web".
 * The <neptun-*> elements only exist after bootstrap, so they cannot be relied
 * on at startup — they are kept only as a late fallback.
 */
export function isNeptunApp(): boolean {
  if (!document.querySelector("app-root")) {
    return false;
  }
  if (document.title.toLowerCase().includes("neptun")) {
    return true;
  }
  if (location.host.toLowerCase().includes("neptun")) {
    return true;
  }
  return !!document.querySelector("neptun-header, neptun-main-menu, [class*='neptun-']");
}

/**
 * The route within the app, with the mount path removed — "/login",
 * "/subjects/registration". Every module matches against this form, which is
 * the same at every institution.
 */
export function appPath(pathname: string = location.pathname): string {
  if (!APP_BASE) {
    return pathname;
  }
  if (!pathname.toLowerCase().startsWith(APP_BASE.toLowerCase())) {
    return pathname;
  }
  return pathname.slice(APP_BASE.length) || "/";
}

/** The inverse of appPath: turns a stored route back into a navigable URL. */
export function appUrl(path: string): string {
  return APP_BASE + path;
}
