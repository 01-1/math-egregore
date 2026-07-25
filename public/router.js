const RESULT_PATH = /^\/r\/[0-9a-f-]+\/?$/;
const STATIC_PATHS = new Set(["/", "/queue", "/queue/", "/submit", "/submit/", "/method", "/method/"]);

export function canonicalizeLegacyUrl() {
  const destination = legacyAppDestination(location.href);
  if (!destination) return false;
  history.replaceState(null, "", destination);
  return true;
}

export function legacyAppDestination(value) {
  const url = value instanceof URL ? value : new URL(value);
  if (!url.hash.startsWith("#/")) return null;

  const legacy = new URL(url.hash.slice(1), url.origin);
  let pathname = legacy.pathname;
  if (pathname === "/" || pathname === "/queue" || pathname === "/queue/") {
    pathname = "/queue";
  } else if (pathname === "/submit" || pathname === "/submit/") {
    pathname = "/submit";
  } else if (pathname === "/method" || pathname === "/method/") {
    pathname = "/method";
  } else if (RESULT_PATH.test(pathname)) {
    pathname = pathname.replace(/\/$/, "");
  } else {
    return null;
  }

  return `${pathname}${legacy.search || url.search}`;
}

export function isAppUrl(url) {
  return url.origin === location.origin && (
    STATIC_PATHS.has(url.pathname) || RESULT_PATH.test(url.pathname)
  );
}

export function navigate(destination) {
  const url = new URL(destination, location.href);
  if (!isAppUrl(url)) {
    location.assign(url.href);
    return;
  }

  // This application has no hash routes. Never let an old or arbitrary hash
  // survive a client-side navigation.
  const next = `${url.pathname}${url.search}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  if (next !== current) history.pushState(null, "", next);
  window.dispatchEvent(new Event("app:navigate"));
}

export function createNavigationCoordinator() {
  let generation = 0;
  return {
    begin() {
      const current = ++generation;
      const isCurrent = () => current === generation;
      return {
        isCurrent,
        commit(callback) {
          if (!isCurrent()) return false;
          callback();
          return true;
        },
      };
    },
  };
}
