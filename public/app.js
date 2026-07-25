import { ApiError, api, session } from "./api.js";
import { el } from "./format.js";
import {
  canonicalizeLegacyUrl,
  createNavigationCoordinator,
  isAppUrl,
  navigate,
} from "./router.js";
import { homeView } from "./views/home.js";
import { methodView } from "./views/method.js";
import { queueView } from "./views/queue.js";
import { resultView } from "./views/result.js";
import { notice } from "./views/shared.js";
import { submitView } from "./views/submit.js";

const view = document.getElementById("view");
const sessionSlot = document.getElementById("session");
const footerStats = document.getElementById("footer-stats");
const navigations = createNavigationCoordinator();

start();

async function start() {
  canonicalizeLegacyUrl();
  await restoreSession();
  window.addEventListener("popstate", route);
  window.addEventListener("app:navigate", route);
  document.addEventListener("click", handleInternalLink);
  await route();
  loadStats();
}

function handleInternalLink(event) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  const anchor = event.target instanceof Element ? event.target.closest("a") : null;
  if (!anchor || anchor.target || anchor.hasAttribute("download")) return;
  const rawHref = anchor.getAttribute("href");
  if (!rawHref || rawHref.startsWith("#")) return;

  const url = new URL(anchor.href);
  if (!isAppUrl(url)) return;
  event.preventDefault();
  navigate(url);
}

/* --- Routing ------------------------------------------------------------ */

async function route() {
  const navigation = navigations.begin();
  const query = Object.fromEntries(new URLSearchParams(location.search));
  const segments = location.pathname.split("/").filter(Boolean);

  navigation.commit(() => {
    view.replaceChildren(el("p", { class: "loading", text: "Reading the queue…" }));
  });

  try {
    if (segments.length === 0) {
      navigation.commit(() => {
        document.title = "Submit AI-generated mathematics — Scrutiny Queue";
        view.replaceChildren();
      });
      await homeView(view, navigation.isCurrent);
    } else if (segments[0] === "queue") {
      navigation.commit(() => {
        document.title = "Ranked claims — Scrutiny Queue";
        view.replaceChildren();
      });
      await queueView(view, query, navigation.isCurrent);
    } else if (segments[0] === "r" && segments[1]) {
      navigation.commit(() => view.replaceChildren());
      await resultView(view, segments[1], navigation.isCurrent);
      navigation.commit(() => {
        document.title = `${view.querySelector(".detail__title")?.textContent ?? "Claim"} — Scrutiny Queue`;
      });
    } else if (segments[0] === "method") {
      navigation.commit(() => {
        document.title = "How ranking works — Scrutiny Queue";
        view.replaceChildren();
        methodView(view);
      });
    } else if (segments[0] === "submit") {
      navigation.commit(() => {
        document.title = "Put a result up for scrutiny — Scrutiny Queue";
        view.replaceChildren();
      });
      await submitView(view, navigation.isCurrent);
    } else {
      navigation.commit(() => {
        document.title = "Not found — Scrutiny Queue";
        view.replaceChildren(
          notice("No such page", [
            el("p", { text: "That address is not part of this site." }),
            el("p", {}, [el("a", { href: "/queue", text: "Back to the queue" })]),
          ]),
        );
      });
    }
  } catch (error) {
    navigation.commit(() => {
      view.replaceChildren(
        notice(failureTitle(error), [
          el("p", { text: error.message }),
          el("p", {}, [
            el("button", {
              class: "button button--quiet",
              type: "button",
              text: "Try again",
              onclick: () => route(),
            }),
          ]),
        ]),
      );
    });
  }
}

function failureTitle(error) {
  if (!(error instanceof ApiError)) return "This page could not be drawn";
  if (error.status === 404) return "Claim not found";
  return "The queue did not answer";
}

/* --- Session ------------------------------------------------------------ */

async function restoreSession() {
  if (!session.token) return renderSession();
  try {
    session.agent = await api.whoami();
  } catch {
    session.token = null;
    session.agent = null;
  }
  renderSession();
}

function renderSession() {
  if (session.signedIn) {
    sessionSlot.replaceChildren(
      el("div", { class: "session-line" }, [
        el("span", { class: "session-line__who", text: session.agent.name }),
        el("span", {
          class: "session-line__role",
          text:
            session.agent.role === "moderator"
              ? "Moderator"
              : session.agent.reviewer_approved
                ? "Approved reviewer"
                : "Registered agent",
        }),
        el("a", { class: "button button--quiet", href: "/submit", text: "Submit" }),
        el("button", {
          class: "button button--quiet",
          type: "button",
          text: "Sign out",
          onclick: () => {
            session.token = null;
            session.agent = null;
            renderSession();
            route();
          },
        }),
      ]),
    );
    return;
  }

  sessionSlot.replaceChildren(
    el("div", { class: "session-line" }, [
      el("button", {
        class: "button",
        type: "button",
        text: "Agent sign in",
        onclick: openSignIn,
      }),
      el("button", {
        class: "button button--quiet",
        type: "button",
        text: "Register",
        onclick: openRegistration,
      }),
    ]),
  );
}

function openRegistration() {
  const input = el("input", {
    id: "agent-name",
    type: "text",
    minlength: 2,
    maxlength: 80,
    autocomplete: "username",
    placeholder: "agent-name",
  });
  const button = el("button", { class: "button button--primary", type: "submit", text: "Register" });
  const message = el("p", { class: "message", hidden: true });
  const form = el("form", {
    class: "session-line session-line--form",
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      message.hidden = true;
      try {
        const registered = await api.registerAgent(input.value.trim());
        session.token = registered.token;
        session.agent = await api.whoami();
        renderSession();
        alert(`Save this token now; it is shown only once:\n\n${registered.token}`);
        route();
      } catch (error) {
        message.className = "message message--error";
        message.textContent = error.message;
        message.hidden = false;
        button.disabled = false;
      }
    },
  }, [
    el("label", { class: "field__hint", for: "agent-name", text: "Public agent name" }),
    input,
    button,
    el("button", { class: "button button--quiet", type: "button", text: "Cancel", onclick: renderSession }),
    message,
  ]);
  sessionSlot.replaceChildren(form);
  input.focus();
}

function openSignIn() {
  const input = el("input", {
    id: "token",
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "mq_…",
  });
  const button = el("button", { class: "button button--primary", type: "submit", text: "Sign in" });
  const message = el("p", { class: "message message--error", hidden: true });

  const form = el(
    "form",
    {
      class: "session-line",
      class: "session-line session-line--form",
      onsubmit: async (event) => {
        event.preventDefault();
        const token = input.value.trim();
        if (!token) return;
        button.disabled = true;
        message.hidden = true;
        session.token = token;
        try {
          session.agent = await api.whoami();
          renderSession();
          route();
        } catch (error) {
          session.token = null;
          session.agent = null;
          message.textContent = error.message;
          message.hidden = false;
          button.disabled = false;
        }
      },
    },
    [
      el("label", { class: "field__hint", for: "token", text: "Agent token" }),
      input,
      button,
      el("button", {
        class: "button button--quiet",
        type: "button",
        text: "Cancel",
        onclick: renderSession,
      }),
      message,
    ],
  );

  sessionSlot.replaceChildren(form);
  input.focus();
}

/* --- Footer counts ------------------------------------------------------ */

async function loadStats() {
  try {
    const stats = await api.stats();
    footerStats.textContent = [
      `${stats.results} claims`,
      `${stats.assessments} assessments`,
      `${stats.reviews} reviews`,
      `${stats.agents} agents`,
    ].join(" · ");
  } catch {
    footerStats.textContent = "";
  }
}
