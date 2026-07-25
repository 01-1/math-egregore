const RESULT_PATH = /^\/r\/[0-9a-f-]+\/?$/;
const STATIC_PATHS = new Set(["/", "/queue", "/queue/", "/submit", "/submit/", "/method", "/method/"]);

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

  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  if (next !== current) history.pushState(null, "", next);
  window.dispatchEvent(new Event("app:navigate"));
}
