const isReel = () => /^\/reels?\//i.test(location.pathname);
const NON_PROFILE_SEGMENT = /^(explore|reels?|p|accounts|direct|stories|tags)\b/i;
const TARGET_QUERY_KEY = "ig_last_reel";
const PENDING_TARGET_KEY = "pendingReelTarget";
const PENDING_TARGET_MAX_AGE_MS = 15 * 60 * 1000;
const LOCATOR_TIMEOUT_MS = 20_000;
const LOCATOR_SCROLL_INTERVAL_MS = 550;
const LOCATOR_SCROLL_WARMUP_MS = 600;
const LOCATOR_SCROLL_STEP_MIN = 220;
const LOCATOR_SCROLL_STEP_RATIO = 0.45;
const HIGHLIGHT_DURATION_MS = 3000;
const REEL_CAPTURE_POLL_MS = 1200;
const PROFILE_UI_SYNC_MS = 1200;
let stopActiveLocator = null;
let clearActiveHighlight = null;
let reelCaptureInFlight = false;
let lastSavedReelKey = "";
let lastProfileActionRow = null;

const isReservedSegment = segment =>
  NON_PROFILE_SEGMENT.test(String(segment || "").replace(/^\/+/, ""));

const getVisibleArea = element => {
  if (!element || !element.getBoundingClientRect) return 0;
  const r = element.getBoundingClientRect();
  const w = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
  const h = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
  return w * h;
};

const getShortcodeFromHref = href => {
  const m = String(href || "").match(/\/(?:reels?|p)\/([^\/?#]+)/i);
  return m ? m[1] : null;
};

const getUsernameFromHref = href => {
  const m = String(href || "").split("?")[0].match(/^\/([^\/]+)\/?$/i);
  if (!m) return null;
  return isReservedSegment(m[1]) ? null : m[1];
};

const getUsernameFromReelsHref = href => {
  const m = String(href || "").split("?")[0].match(/^\/([^\/]+)\/reels\/?$/i);
  if (!m) return null;
  return isReservedSegment(m[1]) ? null : m[1];
};

const isProfile = () => {
  const p = location.pathname;
  // "/username", "/username/", "/username/reels", "/username/reels/"
  if (!/^\/[^\/]+(?:\/reels?)?\/?$/i.test(p)) return false;

  // exclude non-profile top-level paths
  const topSegment = p.split("/").filter(Boolean)[0];
  return !isReservedSegment(topSegment);
};

function getActiveReelContainer() {
  const videos = [...document.querySelectorAll("video")];
  if (videos.length) {
    let bestVideo = null;
    let bestScore = 0;
    for (const video of videos) {
      const visibleArea = getVisibleArea(video);
      if (visibleArea <= 0) continue;
      let score = visibleArea;
      if (!video.paused && !video.ended) score *= 1.35;
      if (score > bestScore) {
        bestScore = score;
        bestVideo = video;
      }
    }

    if (bestVideo) {
      let node = bestVideo.parentElement;
      for (let i = 0; node && i < 10; i += 1) {
        if (node.querySelector('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]')) return node;
        node = node.parentElement;
      }
      return bestVideo.closest("article, [role='presentation'], section, div");
    }
  }

  let candidates = [...document.querySelectorAll("article, [role='presentation'], section")]
    .filter(el => el.querySelector("video"));
  if (!candidates.length) {
    candidates = [...document.querySelectorAll("div")].filter(el => el.querySelector("video"));
  }
  if (!candidates.length) return null;

  let best = null;
  let bestArea = 0;
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
    const area = w * h;
    if (area > bestArea) {
      bestArea = area;
      best = el;
    }
  }
  return best;
}

function getShortcodeFromActiveReelDom() {
  const root = getActiveReelContainer() || document;
  let bestShortcode = null;
  let bestArea = -1;
  for (const a of root.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]')) {
    const shortcode = getShortcodeFromHref(a.getAttribute("href"));
    if (!shortcode) continue;
    const area = getVisibleArea(a);
    if (area > bestArea) {
      bestArea = area;
      bestShortcode = shortcode;
    }
  }
  return bestShortcode;
}

const getShortcode = () => {
  const domShortcode = getShortcodeFromActiveReelDom();
  if (domShortcode) return domShortcode;
  const m = location.pathname.match(/^\/reels?\/([^\/?#]+)/i);
  return m && m[1] ? m[1] : null;
};

const getUsernameFromReelDom = () => {
  const activeRoot = getActiveReelContainer();
  if (activeRoot) {
    for (const a of activeRoot.querySelectorAll('a[href^="/"]')) {
      const href = a.getAttribute("href") || "";
      const userFromReelsHref = getUsernameFromReelsHref(href);
      if (userFromReelsHref) return userFromReelsHref;
    }
    for (const a of activeRoot.querySelectorAll('a[href^="/"]')) {
      const href = a.getAttribute("href") || "";
      const userFromHref = getUsernameFromHref(href);
      if (userFromHref) return userFromHref;
    }
  }

  // Most reliable when present: "/username/reels/".
  for (const a of document.querySelectorAll('a[href^="/"]')) {
    const href = a.getAttribute("href") || "";
    const userFromReelsHref = getUsernameFromReelsHref(href);
    if (userFromReelsHref) return userFromReelsHref;
  }

  // Typical stable link on reel pages: "/username/".
  const strictLink = document.querySelector('a[href^="/"][href$="/"]')?.getAttribute("href");
  if (strictLink) {
    const userFromHref = getUsernameFromHref(strictLink);
    if (userFromHref) return userFromHref;
  }

  // Fallback: any single-segment profile-ish link.
  for (const a of document.querySelectorAll('a[href^="/"]')) {
    const href = a.getAttribute("href") || "";
    const userFromHref = getUsernameFromHref(href);
    if (userFromHref) return userFromHref;
  }
  return null;
};

const getUsernameFromProfilePath = () => location.pathname.split("/")[1];

const getUsernameFromReferrer = () => {
  try {
    if (!document.referrer) return null;
    const ref = new URL(document.referrer);
    if (!/instagram\.com$/i.test(ref.hostname)) return null;
    const segments = ref.pathname.split("/").filter(Boolean);
    const candidate = segments[0];
    return candidate && !isReservedSegment(candidate) ? candidate : null;
  } catch {
    return null;
  }
};

async function saveLastReel(username, shortcode) {
  const key = "lastSeenByUser";
  const store = (await browser.storage.local.get(key))[key] || {};
  store[username] = {
    shortcode,
    permalink: `https://www.instagram.com/reel/${shortcode}/`,
    seenAt: Date.now()
  };
  await browser.storage.local.set({ [key]: store });
}

async function getLastReel(username) {
  const key = "lastSeenByUser";
  const store = (await browser.storage.local.get(key))[key] || {};
  return store[username] || null;
}

async function setPendingTarget(username, shortcode) {
  await browser.storage.local.set({
    [PENDING_TARGET_KEY]: { username, shortcode, createdAt: Date.now() }
  });
}

async function getPendingTarget() {
  return (await browser.storage.local.get(PENDING_TARGET_KEY))[PENDING_TARGET_KEY] || null;
}

async function clearPendingTarget() {
  await browser.storage.local.remove(PENDING_TARGET_KEY);
}

const getShortcodeFromSaved = last => {
  if (last?.shortcode) return last.shortcode;
  return getShortcodeFromHref(last?.permalink || "");
};

const buildProfileReelLocationUrl = (username, shortcode) => {
  const url = new URL(`https://www.instagram.com/${username}/reels/`);
  url.searchParams.set(TARGET_QUERY_KEY, shortcode);
  return url.toString();
};

const normalizePath = pathname => {
  const normalized = String(pathname || "/").replace(/\/+$/, "");
  return normalized || "/";
};

const isSameTargetUrl = targetUrl => {
  const current = new URL(location.href);
  const target = new URL(targetUrl, location.origin);
  return (
    normalizePath(current.pathname) === normalizePath(target.pathname) &&
    current.searchParams.get(TARGET_QUERY_KEY) === target.searchParams.get(TARGET_QUERY_KEY)
  );
};

function findProfileActionRow() {
  const header = document.querySelector("header");
  if (!header) return null;

  const candidates = [...header.querySelectorAll("section, div")];
  let best = null;
  let bestScore = -1;

  for (const candidate of candidates) {
    if (!candidate.isConnected) continue;
    const controls = candidate.querySelectorAll('button, a[role="button"], div[role="button"]');
    if (controls.length < 2 || controls.length > 8) continue;

    const rect = candidate.getBoundingClientRect();
    if (rect.width < 180 || rect.height > 160) continue;

    let visibleControls = 0;
    for (const control of controls) {
      const r = control.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) visibleControls += 1;
    }
    if (visibleControls < 2) continue;

    const score = visibleControls * 100 + rect.width - rect.height;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}

function styleInlineButton(btn) {
  if (btn.dataset.mountMode === "inline") return;
  btn.style.cssText = `
    appearance: none;
    border: 1px solid rgb(54,54,54);
    background: rgb(38,38,38);
    color: rgb(245,245,245);
    border-radius: 8px;
    padding: 7px 14px;
    margin-left: 8px;
    font: 600 14px/18px system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif;
    cursor: pointer;
    white-space: nowrap;
    align-self: stretch;
  `;
  btn.dataset.mountMode = "inline";
}

function styleFloatingButton(btn) {
  if (btn.dataset.mountMode === "floating") return;
  btn.style.cssText = `
    position: fixed;
    bottom: 86px;
    right: 18px;
    z-index: 999999;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid rgba(0,0,0,.2);
    background: white;
    color: black;
    cursor: pointer;
    font: 14px/1.2 system-ui, sans-serif;
  `;
  btn.dataset.mountMode = "floating";
}

function ensureButton(username) {
  const id = "ig-last-reel-btn";
  let btn = document.getElementById(id);
  if (!btn) {
    btn = document.createElement("button");
    btn.id = id;
    btn.type = "button";
    btn.textContent = "Go to last watched Reel location";
    btn.addEventListener("click", async () => {
      const activeUsername = btn.dataset.username;
      if (!activeUsername) return;
      const last = await getLastReel(activeUsername);
      const shortcode = getShortcodeFromSaved(last);
      if (!shortcode) {
        btn.textContent = "No saved Reel for this user";
        setTimeout(() => (btn.textContent = "Go to last watched Reel location"), 1500);
        return;
      }
      await setPendingTarget(activeUsername, shortcode);
      const locationUrl = buildProfileReelLocationUrl(activeUsername, shortcode);
      if (isSameTargetUrl(locationUrl)) {
        focusReelLocationOnProfile();
        return;
      }
      location.assign(locationUrl);
    });
  }

  btn.dataset.username = username;

  // Keep previously chosen inline row stable across transient IG rerenders.
  if (lastProfileActionRow && !lastProfileActionRow.isConnected) {
    lastProfileActionRow = null;
  }

  let actionRow = lastProfileActionRow;
  if (!actionRow) actionRow = findProfileActionRow();

  if (actionRow && actionRow.isConnected) {
    lastProfileActionRow = actionRow;
    styleInlineButton(btn);
    if (btn.parentElement !== actionRow) actionRow.appendChild(btn);
    return;
  }

  // If already inline inside profile header, do not jump to floating on temporary misses.
  if (btn.parentElement?.closest("header")) {
    styleInlineButton(btn);
    return;
  }

  lastProfileActionRow = null;
  styleFloatingButton(btn);
  if (btn.parentElement !== document.body) document.body.appendChild(btn);
}

function removeButton() {
  document.getElementById("ig-last-reel-btn")?.remove();
}

const getTargetShortcodeFromUrl = () => new URLSearchParams(location.search).get(TARGET_QUERY_KEY);

function clearTargetShortcodeFromUrl() {
  const url = new URL(location.href);
  if (!url.searchParams.has(TARGET_QUERY_KEY)) return;
  url.searchParams.delete(TARGET_QUERY_KEY);
  const nextSearch = url.searchParams.toString();
  history.replaceState(history.state, "", `${url.pathname}${nextSearch ? `?${nextSearch}` : ""}${url.hash}`);
}

const isElementScrollable = element => {
  if (!element) return false;
  if (
    element === document.scrollingElement ||
    element === document.documentElement ||
    element === document.body
  ) {
    const root = document.scrollingElement || document.documentElement;
    return root.scrollHeight > root.clientHeight + 8;
  }

  const style = getComputedStyle(element);
  const overflowY = style.overflowY;
  const canScroll = overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
  return canScroll && element.scrollHeight > element.clientHeight + 8;
};

function getScrollContainer() {
  const main = document.querySelector('main[role="main"], main, [role="main"]');
  const candidates = [
    main?.parentElement,
    main,
    document.scrollingElement,
    document.documentElement,
    document.body
  ];

  for (const candidate of candidates) {
    if (isElementScrollable(candidate)) return candidate;
  }
  return document.scrollingElement || document.documentElement || document.body;
}

function getContainerScrollTop(container) {
  if (
    container === document.scrollingElement ||
    container === document.documentElement ||
    container === document.body
  ) {
    return window.scrollY || (document.scrollingElement || document.documentElement).scrollTop || 0;
  }
  return container.scrollTop || 0;
}

function smartScrollBy(
  amount = Math.max(LOCATOR_SCROLL_STEP_MIN, Math.floor(window.innerHeight * LOCATOR_SCROLL_STEP_RATIO)),
  behavior = "smooth"
) {
  const container = getScrollContainer();
  if (!container) return;

  if (
    container === document.scrollingElement ||
    container === document.documentElement ||
    container === document.body
  ) {
    window.scrollBy({ top: amount, left: 0, behavior });
    return;
  }
  container.scrollBy({ top: amount, left: 0, behavior });
}

function findReelTileAnchor(shortcode) {
  for (const a of document.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]')) {
    const href = a.getAttribute("href") || "";
    const m = href.match(/\/(?:reels?|p)\/([^\/?#]+)/i);
    if (m?.[1] === shortcode) return a;
  }
  return null;
}

function highlightTile(anchor) {
  if (typeof clearActiveHighlight === "function") clearActiveHighlight();

  const tile = anchor.closest("article, div");
  const el = tile || anchor;
  const prev = el.style.outline;
  const prevOffset = el.style.outlineOffset;
  const onClickCapture = event => {
    const nextReelAnchor = event.target?.closest?.('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]');
    if (nextReelAnchor && !el.contains(nextReelAnchor)) teardown();
  };

  let stopped = false;
  let timeoutId = null;
  const teardown = () => {
    if (stopped) return;
    stopped = true;
    el.style.outline = prev;
    el.style.outlineOffset = prevOffset;
    document.removeEventListener("click", onClickCapture, true);
    if (timeoutId) clearTimeout(timeoutId);
    if (clearActiveHighlight === teardown) clearActiveHighlight = null;
  };

  clearActiveHighlight = teardown;
  el.style.outline = "3px solid #4f7cff";
  el.style.outlineOffset = "4px";
  document.addEventListener("click", onClickCapture, true);
  timeoutId = setTimeout(teardown, HIGHLIGHT_DURATION_MS);
}

async function focusReelLocationOnProfile() {
  const username = getUsernameFromProfilePath();
  if (!username) return;

  const fromUrl = getTargetShortcodeFromUrl();
  const pending = await getPendingTarget();
  const pendingValid =
    pending &&
    pending.username &&
    pending.shortcode &&
    String(pending.username).toLowerCase() === String(username).toLowerCase() &&
    Date.now() - Number(pending.createdAt || 0) < PENDING_TARGET_MAX_AGE_MS;

  const shortcode = fromUrl || (pendingValid ? pending.shortcode : null);
  if (!shortcode) return;

  const targetUrl = buildProfileReelLocationUrl(username, shortcode);
  if (!isSameTargetUrl(targetUrl)) {
    location.assign(targetUrl);
    return;
  }

  if (typeof stopActiveLocator === "function") stopActiveLocator();

  let stopped = false;
  let observer = null;
  let scrollTimer = null;
  let timeoutTimer = null;
  let observerQueued = false;

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (observer) observer.disconnect();
    if (scrollTimer) clearInterval(scrollTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (stopActiveLocator === cleanup) stopActiveLocator = null;
  };

  stopActiveLocator = cleanup;

  const tryFindAndFocus = () => {
    if (stopped) return false;
    const anchor = findReelTileAnchor(shortcode);
    if (!anchor) return false;

    cleanup();
    anchor.scrollIntoView({ behavior: "smooth", block: "center" });
    highlightTile(anchor);
    clearTargetShortcodeFromUrl();
    clearPendingTarget();
    return true;
  };

  if (tryFindAndFocus()) return;

  const observeRoot = document.body || document.documentElement;
  if (!observeRoot) return;

  observer = new MutationObserver(() => {
    if (observerQueued || stopped) return;
    observerQueued = true;
    requestAnimationFrame(() => {
      observerQueued = false;
      tryFindAndFocus();
    });
  });
  observer.observe(observeRoot, { childList: true, subtree: true, attributes: true });

  scrollTimer = setInterval(() => {
    if (stopped) return;
    if (Date.now() - Number(pending?.createdAt || 0) < LOCATOR_SCROLL_WARMUP_MS) {
      tryFindAndFocus();
      return;
    }

    const container = getScrollContainer();
    const before = getContainerScrollTop(container);
    smartScrollBy();
    const after = getContainerScrollTop(container);
    if (Math.abs(after - before) < 2) {
      // Fallback nudge if smooth step had no visible movement.
      smartScrollBy(Math.max(420, Math.floor(window.innerHeight * 0.7)), "auto");
    }
    tryFindAndFocus();
  }, LOCATOR_SCROLL_INTERVAL_MS);

  timeoutTimer = setTimeout(() => {
    if (stopped) return;
    cleanup();
    console.log("[IG Last Reel] Could not find reel tile on profile (timeout)", { shortcode });
  }, LOCATOR_TIMEOUT_MS);
}

async function waitForUsernameFromReelDom(retries = 20, delayMs = 300) {
  for (let i = 0; i < retries; i += 1) {
    const username = getUsernameFromReelDom();
    if (username) return username;
    await new Promise(resolve => setTimeout(resolve, delayMs));
  }
  return null;
}

async function onReelPage(retries = 20, delayMs = 300) {
  if (reelCaptureInFlight) return;
  reelCaptureInFlight = true;

  try {
    const shortcode = getShortcode();
    const username = (await waitForUsernameFromReelDom(retries, delayMs)) || getUsernameFromReferrer();
    if (!shortcode || !username) return;

    const saveKey = `${String(username).toLowerCase()}:${shortcode}`;
    if (saveKey === lastSavedReelKey) return;

    await saveLastReel(username, shortcode);
    lastSavedReelKey = saveKey;
    // quick debug:
    console.log("[IG Last Reel] saved", { username, shortcode });
  } finally {
    reelCaptureInFlight = false;
  }
}

async function onProfilePage() {
  const username = getUsernameFromProfilePath();
  if (!username) return;

  ensureButton(username);
  focusReelLocationOnProfile();
}

function run() {
  if (isReel()) onReelPage();
  if (isProfile()) onProfilePage();
  if (!isProfile()) removeButton();
}

// Instagram is SPA: watch URL changes (path + query)
let lastRoute = `${location.pathname}${location.search}`;
setInterval(() => {
  const nextRoute = `${location.pathname}${location.search}`;
  if (nextRoute !== lastRoute) {
    lastRoute = nextRoute;
    run();
  }
}, 500);

// Reels can change active video without route changes.
setInterval(() => {
  if (isReel()) onReelPage(4, 180);
}, REEL_CAPTURE_POLL_MS);

// Profile header can re-render after initial route change.
setInterval(() => {
  if (!isProfile()) return;
  const username = getUsernameFromProfilePath();
  if (username) ensureButton(username);
}, PROFILE_UI_SYNC_MS);

run();
