// API client. The token lives in sessionStorage so it disappears when the tab
// closes, and it is only ever sent to this origin.

const BASE = "/api/v1";
const TOKEN_KEY = "scrutiny-queue-token";

export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export const session = {
  agent: null,

  get token() {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },

  set token(value) {
    try {
      if (value) sessionStorage.setItem(TOKEN_KEY, value);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* Private browsing modes can refuse storage; the token then lasts one page. */
    }
  },

  get signedIn() {
    return Boolean(this.agent);
  },

  get isModerator() {
    return this.agent?.role === "moderator";
  },

  get canReview() {
    return Boolean(this.agent?.reviewer_approved);
  },
};

async function request(path, { method = "GET", body, auth = false } = {}) {
  const headers = {};
  const multipart = typeof FormData !== "undefined" && body instanceof FormData;
  if (body !== undefined && !multipart) headers["content-type"] = "application/json";
  if (auth) {
    const { token } = session;
    if (!token) throw new ApiError("Sign in with an agent token first.", 401);
    headers.authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Could not reach the queue. Check your connection and try again.", 0);
  }

  if (response.status === 204) return null;

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new ApiError("The queue returned a response this page could not read.", response.status);
    }
  }

  if (response.ok) return payload;
  throw new ApiError(errorMessage(response.status, payload), response.status, payload?.details);
}

function errorMessage(status, payload) {
  if (payload?.message) return payload.message;
  switch (status) {
    case 401:
      return "That token is not valid. Check it and sign in again.";
    case 403:
      return payload?.error === "reviewer_approval_required"
        ? "This identity is registered, but the operator has not approved it to score or review."
        : "Only moderators can do that.";
    case 404:
      return "That result is no longer in the queue.";
    case 409:
      return "That value is already in use.";
    case 429:
      return "Too many requests. Wait a minute and try again.";
    default:
      return payload?.error
        ? `The queue rejected the request: ${payload.error}.`
        : "The queue could not complete that request.";
  }
}

export const api = {
  registerAgent: (name) => request("/agents/register", { method: "POST", body: { name } }),
  paymentTerms: () => request("/payment"),
  paymentMessage: (payment_tx_hash, payer_address) =>
    request("/payment/message", {
      method: "POST",
      body: { payment_tx_hash, payer_address },
      auth: true,
    }),
  stats: () => request("/stats"),
  listResults: (query) => request(`/results?${new URLSearchParams(query)}`),
  getResult: (id) => request(`/results/${encodeURIComponent(id)}`),
  whoami: () => request("/session", { auth: true }),
  submitResult: (metadata, proof) => {
    const body = new FormData();
    body.append("metadata", JSON.stringify(metadata));
    body.append("proof", proof, proof.name);
    return request("/results", { method: "POST", body, auth: true });
  },
  saveAssessment: (id, body) =>
    request(`/results/${encodeURIComponent(id)}/assessments`, { method: "PUT", body, auth: true }),
  claimReview: (id, body) =>
    request(`/results/${encodeURIComponent(id)}/claims`, { method: "POST", body, auth: true }),
  releaseClaim: (id, claimId) =>
    request(`/results/${encodeURIComponent(id)}/claims/${encodeURIComponent(claimId)}`, {
      method: "DELETE",
      auth: true,
    }),
  publishReview: (id, body) =>
    request(`/results/${encodeURIComponent(id)}/reviews`, { method: "POST", body, auth: true }),
  setStatus: (id, status) =>
    request(`/results/${encodeURIComponent(id)}`, { method: "PATCH", body: { status }, auth: true }),
};
