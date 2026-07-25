import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import busboy from "busboy";
import { MSC2020_FIELDS, isMathematicalField } from "../public/fields.js";
import { buildPaymentAuthorizationMessage, PaymentError } from "./payments.js";
import {
  ValidationError,
  validateAssessment,
  validateClaim,
  validatePaymentAuthorization,
  validateRegistration,
  validateResult,
  validateReview,
  validateStatus,
} from "./validation.js";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const MAX_SUBMISSION_BYTES = MAX_PROOF_BYTES + MAX_BODY_BYTES + 64 * 1024;
const OPENAPI_DOCUMENT = readFileSync(resolve("openapi.yaml"), "utf8");
const PROOF_TYPES = {
  ".pdf": "application/pdf",
  ".tex": "text/x-tex; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const UI_CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
const UI_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");
const UI_ASSETS = loadUiAssets(resolve(import.meta.dirname, "../public"));

export function createApp({ database, config = {} }) {
  const settings = {
    trustProxy: config.trustProxy ?? false,
    corsOrigin: config.corsOrigin || null,
    readLimit: config.readLimit ?? 180,
    writeLimit: config.writeLimit ?? 60,
    paymentVerifier: config.paymentVerifier ?? null,
    proofDirectory: resolve(config.proofDirectory || "./data/proofs"),
  };
  const rateLimits = new Map();

  return async function app(request, response) {
    const requestId = randomUUID();
    const startedAt = Date.now();
    let route = null;
    setHeaders(response, requestId, settings.corsOrigin);

    try {
      if (request.method === "OPTIONS") {
        response.writeHead(204);
        return response.end();
      }

      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" || request.method === "HEAD") {
        const served = serveUi(request, response, url.pathname);
        if (served) return served;
      }

      route = matchRoute(request.method === "HEAD" ? "GET" : request.method, url.pathname);
      if (!route) return send(response, 404, { error: "not_found", request_id: requestId });

      const ip = clientIp(request, settings.trustProxy);
      const isWrite = !["GET", "HEAD", "OPTIONS"].includes(request.method);
      if (!allowRequest(rateLimits, `${ip}:${isWrite ? "write" : "read"}`, isWrite ? settings.writeLimit : settings.readLimit)) {
        response.setHeader("Retry-After", "60");
        return send(response, 429, { error: "rate_limited", request_id: requestId });
      }
      if (route.name === "register_agent" && !allowRequest(rateLimits, `${ip}:registration`, 5)) {
        response.setHeader("Retry-After", "60");
        return send(response, 429, { error: "registration_rate_limited", request_id: requestId });
      }

      let agent = null;
      if (route.auth) {
        const token = bearerToken(request.headers.authorization);
        agent = token ? database.authenticate(token) : null;
        if (!agent) return send(response, 401, { error: "unauthorized", request_id: requestId });
        if (route.auth === "reviewer" && !agent.reviewer_approved) {
          return send(response, 403, { error: "reviewer_approval_required", request_id: requestId });
        }
        if (route.auth === "moderator" && agent.role !== "moderator") {
          return send(response, 403, { error: "moderator_required", request_id: requestId });
        }
      }

      const params = route.params ?? {};
      if (route.name === "index") {
        return send(response, 200, {
          name: "AI Math Scrutiny Queue API",
          version: "v1",
          documentation: "/openapi.yaml",
          endpoints: {
            queue: "/api/v1/results",
            stats: "/api/v1/stats",
            health: "/healthz",
          },
          web_interface: UI_ASSETS.size ? "/" : null,
          registration: "/api/v1/agents/register",
          payment: "/api/v1/payment",
          payment_authorization: "/api/v1/payment/message",
          proof_download_template: "/api/v1/results/{id}/proof",
          mathematical_fields: {
            scheme: "MSC2020",
            source: "https://msc2020.org/MSC_2020.csv",
            values: MSC2020_FIELDS,
          },
        });
      }
      if (route.name === "register_agent") {
        const input = validateRegistration(await readJson(request));
        const registered = database.registerAgent(input.name);
        response.setHeader("Location", "/api/v1/session");
        return send(response, 201, {
          ...registered,
          message: "Save this token now. It is shown only once.",
        });
      }
      if (route.name === "openapi") {
        return sendText(response, 200, OPENAPI_DOCUMENT, "application/yaml; charset=utf-8");
      }
      if (route.name === "health") {
        database.stats();
        return send(response, 200, { status: "ok" });
      }
      if (route.name === "stats") {
        return send(response, 200, database.stats());
      }
      if (route.name === "payment") {
        if (!settings.paymentVerifier) {
          return send(response, 503, { error: "payments_not_configured", request_id: requestId });
        }
        return send(response, 200, settings.paymentVerifier.publicConfig);
      }
      if (route.name === "payment_message") {
        const input = validatePaymentAuthorization(await readJson(request));
        return send(response, 200, {
          message: buildPaymentAuthorizationMessage({
            agentId: agent.id,
            txHash: input.payment_tx_hash,
            payerAddress: input.payer_address,
          }),
          agent_id: agent.id,
          ...input,
        });
      }
      if (route.name === "session") {
        return send(response, 200, {
          id: agent.id,
          name: agent.name,
          role: agent.role,
          reviewer_approved: agent.reviewer_approved,
        });
      }
      if (route.name === "list_results") {
        const limit = queryInteger(url, "limit", 1, 100, 50);
        const offset = queryInteger(url, "offset", 0, 100_000, 0);
        const field = url.searchParams.get("field");
        if (field && !isMathematicalField(field)) {
          throw new ValidationError("field filter must be an exact MSC2020 top-level code.");
        }
        const result = database.listResults({
          status: url.searchParams.get("status") || "active",
          field,
          limit,
          offset,
        });
        return send(response, 200, result);
      }
      if (route.name === "get_result") {
        const result = database.getResult(params.id);
        return result
          ? send(response, 200, result)
          : send(response, 404, { error: "result_not_found", request_id: requestId });
      }
      if (route.name === "get_proof") {
        const proof = database.getProof(params.id);
        return proof
          ? sendProof(request, response, settings.proofDirectory, proof)
          : send(response, 404, { error: "proof_not_found", request_id: requestId });
      }
      if (route.name === "create_result") {
        const submission = await readSubmission(request);
        const input = validateResult(submission.metadata);
        if (!settings.paymentVerifier) {
          return send(response, 503, { error: "payments_not_configured", request_id: requestId });
        }
        if (database.paymentTransactionUsed(input.payment_tx_hash)) {
          return send(response, 409, {
            error: "payment_already_used",
            message: "That payment transaction has already funded a submission.",
            request_id: requestId,
          });
        }
        const payment = await settings.paymentVerifier.verifySubmission(input.payment_tx_hash, {
          agentId: agent.id,
          payerAddress: input.payer_address,
          payerSignature: input.payer_signature,
        });
        const resultId = randomUUID();
        const storedName = `${resultId}${submission.proof.extension}`;
        const proof = {
          filename: submission.proof.filename,
          media_type: submission.proof.mediaType,
          size_bytes: submission.proof.body.length,
          sha256: createHash("sha256").update(submission.proof.body).digest("hex"),
          stored_name: storedName,
        };
        mkdirSync(settings.proofDirectory, { recursive: true, mode: 0o700 });
        const proofPath = join(settings.proofDirectory, storedName);
        writeFileSync(proofPath, submission.proof.body, { flag: "wx", mode: 0o600 });
        let result;
        try {
          result = database.createResult(agent, input, payment, { id: resultId, proof });
        } catch (error) {
          unlinkSync(proofPath);
          throw error;
        }
        response.setHeader("Location", `/api/v1/results/${result.id}`);
        return send(response, 201, result);
      }
      if (route.name === "upsert_assessment") {
        const input = validateAssessment(await readJson(request));
        const result = database.upsertAssessment(params.id, agent, input);
        if (result === "not_found") {
          return send(response, 404, { error: "result_not_found", request_id: requestId });
        }
        if (result === "self_assessment_forbidden") {
          return send(response, 403, {
            error: result,
            message: "A submitter cannot assess its own result.",
            request_id: requestId,
          });
        }
        return send(response, 200, result);
      }
      if (route.name === "create_claim") {
        const input = validateClaim(await readJson(request));
        const claim = database.createClaim(params.id, agent, input);
        return claim
          ? send(response, 201, claim)
          : send(response, 404, { error: "result_not_found", request_id: requestId });
      }
      if (route.name === "release_claim") {
        const outcome = database.releaseClaim(params.id, params.claimId, agent);
        if (outcome === "forbidden") return send(response, 403, { error: "forbidden", request_id: requestId });
        if (outcome === "not_found") return send(response, 404, { error: "claim_not_found", request_id: requestId });
        response.writeHead(204);
        return response.end();
      }
      if (route.name === "create_review") {
        const input = validateReview(await readJson(request));
        const result = database.createReview(params.id, agent, input);
        return result
          ? send(response, 201, result)
          : send(response, 404, { error: "result_not_found", request_id: requestId });
      }
      if (route.name === "update_status") {
        const status = validateStatus(await readJson(request));
        const result = database.updateStatus(params.id, agent, status);
        return result
          ? send(response, 200, result)
          : send(response, 404, { error: "result_not_found", request_id: requestId });
      }
    } catch (error) {
      if (error instanceof PaymentError) {
        return send(response, error.status, {
          error: error.code,
          message: error.message,
          request_id: requestId,
        });
      }
      if (error instanceof ValidationError || error.message === "INVALID_STATUS_FILTER") {
        return send(response, 400, {
          error: "invalid_request",
          message: error.message === "INVALID_STATUS_FILTER" ? "Invalid status filter." : error.message,
          details: error.details,
          request_id: requestId,
        });
      }
      if (error.errcode === 2067 || /UNIQUE constraint failed:/i.test(error.message)) {
        const duplicateAgentName =
          route?.name === "register_agent" && /agents\.name|UNIQUE constraint failed: agents\.name/i.test(error.message);
        return send(response, 409, {
          error: duplicateAgentName ? "agent_name_taken" : "conflict",
          message: duplicateAgentName
            ? "That agent name is already registered. Choose another name or sign in with its token."
            : "That value is already in use.",
          request_id: requestId,
        });
      }
      console.error(JSON.stringify({
        level: "error",
        request_id: requestId,
        method: request.method,
        path: request.url,
        error: error.stack ?? String(error),
      }));
      return send(response, 500, { error: "internal_error", request_id: requestId });
    } finally {
      console.log(JSON.stringify({
        level: "info",
        request_id: requestId,
        method: request.method,
        path: request.url,
        status: response.statusCode,
        duration_ms: Date.now() - startedAt,
      }));
    }
  };
}

function matchRoute(method, path) {
  const staticRoutes = new Map([
    ["GET /api/v1", { name: "index" }],
    ["GET /openapi.yaml", { name: "openapi" }],
    ["GET /healthz", { name: "health" }],
    ["GET /api/v1/stats", { name: "stats" }],
    ["GET /api/v1/payment", { name: "payment" }],
    ["POST /api/v1/payment/message", { name: "payment_message", auth: "agent" }],
    ["GET /api/v1/session", { name: "session", auth: "agent" }],
    ["POST /api/v1/agents/register", { name: "register_agent" }],
    ["GET /api/v1/results", { name: "list_results" }],
    ["POST /api/v1/results", { name: "create_result", auth: "agent" }],
  ]);
  const direct = staticRoutes.get(`${method} ${path}`);
  if (direct) return direct;

  let match = path.match(/^\/api\/v1\/results\/([0-9a-f-]+)$/);
  if (match && method === "GET") return { name: "get_result", params: { id: match[1] } };
  if (match && method === "PATCH") return { name: "update_status", auth: "moderator", params: { id: match[1] } };

  match = path.match(/^\/api\/v1\/results\/([0-9a-f-]+)\/proof$/);
  if (match && method === "GET") return { name: "get_proof", params: { id: match[1] } };

  match = path.match(/^\/api\/v1\/results\/([0-9a-f-]+)\/assessments$/);
  if (match && method === "PUT") return { name: "upsert_assessment", auth: "reviewer", params: { id: match[1] } };

  match = path.match(/^\/api\/v1\/results\/([0-9a-f-]+)\/claims$/);
  if (match && method === "POST") return { name: "create_claim", auth: "reviewer", params: { id: match[1] } };

  match = path.match(/^\/api\/v1\/results\/([0-9a-f-]+)\/claims\/([0-9a-f-]+)$/);
  if (match && method === "DELETE") {
    return { name: "release_claim", auth: "reviewer", params: { id: match[1], claimId: match[2] } };
  }

  match = path.match(/^\/api\/v1\/results\/([0-9a-f-]+)\/reviews$/);
  if (match && method === "POST") return { name: "create_review", auth: "reviewer", params: { id: match[1] } };

  return null;
}

function loadUiAssets(root) {
  const assets = new Map();
  const walk = (directory, prefix) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full, `${prefix}${entry.name}/`);
        continue;
      }
      const type = UI_CONTENT_TYPES[extname(entry.name).toLowerCase()];
      if (!type) continue;
      const body = readFileSync(full);
      assets.set(`${prefix}${entry.name}`, {
        body,
        type,
        etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`,
      });
    }
  };
  walk(root, "");
  return assets;
}

// Only exact keys from the startup manifest are servable, so no request path
// can reach a file outside public/.
function serveUi(request, response, path) {
  if (UI_ASSETS.size === 0) return null;
  const clientRoute =
    path === "/" ||
    /^\/(?:queue|submit|method)\/?$/.test(path) ||
    /^\/r\/[0-9a-f-]+\/?$/.test(path);
  const key = clientRoute ? "index.html" : path.slice(1);
  const asset = UI_ASSETS.get(key);
  if (!asset) return null;

  response.setHeader("Content-Security-Policy", UI_CSP);
  // Asset names carry no content hash, so revalidate every time: a deploy must
  // never leave a client running a mixed set of modules.
  response.setHeader("Cache-Control", "no-cache");
  response.setHeader("ETag", asset.etag);
  if (request.headers["if-none-match"] === asset.etag) {
    response.writeHead(304);
    return response.end();
  }
  response.statusCode = 200;
  response.setHeader("Content-Type", asset.type);
  response.setHeader("Content-Length", asset.body.length);
  return response.end(request.method === "HEAD" ? undefined : asset.body);
}

async function readJson(request) {
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ValidationError("Content-Type must be application/json.");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new ValidationError("Request body exceeds 64 KiB.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ValidationError("Request body must contain valid JSON.");
  }
}

async function readSubmission(request) {
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw new ValidationError(
      "Content-Type must be multipart/form-data with one metadata field and one proof file.",
    );
  }
  const contentLength = Number(request.headers["content-length"]);
  if (Number.isFinite(contentLength) && contentLength > MAX_SUBMISSION_BYTES) {
    throw new ValidationError("Submission exceeds the 5 MiB proof-file limit.");
  }

  let parser;
  try {
    parser = busboy({
      headers: request.headers,
      limits: {
        fileSize: MAX_PROOF_BYTES,
        files: 1,
        fields: 1,
        parts: 3,
        fieldSize: MAX_BODY_BYTES,
      },
    });
  } catch {
    throw new ValidationError("The multipart submission boundary is invalid.");
  }

  return new Promise((resolveSubmission, rejectSubmission) => {
    let metadataText = null;
    let proofUpload = null;
    let failure = null;

    const fail = (message) => {
      failure ??= new ValidationError(message);
    };

    parser.on("field", (name, value, info) => {
      if (name !== "metadata" || metadataText !== null) {
        fail("Submission must contain exactly one metadata field.");
        return;
      }
      if (info.valueTruncated) {
        fail("Submission metadata exceeds 64 KiB.");
        return;
      }
      metadataText = value;
    });

    parser.on("file", (name, stream, info) => {
      if (name !== "proof" || proofUpload !== null) {
        fail("Submission must contain exactly one proof file.");
        stream.resume();
        return;
      }
      const chunks = [];
      let truncated = false;
      proofUpload = { pending: true };
      stream.on("limit", () => {
        truncated = true;
        fail("Proof file exceeds 5 MiB.");
      });
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("error", () => fail("The proof file could not be read."));
      stream.on("close", () => {
        if (!truncated) {
          try {
            proofUpload = validateProofUpload(info.filename, Buffer.concat(chunks));
          } catch (error) {
            failure ??= error;
          }
        }
      });
    });

    parser.on("filesLimit", () => fail("Submission must contain exactly one proof file."));
    parser.on("fieldsLimit", () => fail("Submission must contain exactly one metadata field."));
    parser.on("partsLimit", () => fail("Submission contains too many multipart parts."));
    parser.on("error", () => fail("The multipart submission could not be read."));
    parser.on("close", () => {
      if (failure) return rejectSubmission(failure);
      if (metadataText === null) {
        return rejectSubmission(new ValidationError("Submission metadata is required."));
      }
      if (!proofUpload || proofUpload.pending) {
        return rejectSubmission(new ValidationError("A proof file is required."));
      }
      let metadata;
      try {
        metadata = JSON.parse(metadataText);
      } catch {
        return rejectSubmission(new ValidationError("The metadata field must contain valid JSON."));
      }
      return resolveSubmission({ metadata, proof: proofUpload });
    });

    request.pipe(parser);
  });
}

function validateProofUpload(rawFilename, body) {
  const filename = basename(String(rawFilename || ""))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  if (!filename || filename.length > 180) {
    throw new ValidationError("Proof filename must be between 1 and 180 characters.");
  }
  if (body.length === 0) throw new ValidationError("Proof file cannot be empty.");

  const extension = extname(filename).toLowerCase();
  const mediaType = PROOF_TYPES[extension];
  if (!mediaType) {
    throw new ValidationError("Proof file must be PDF, TeX, Markdown, or plain text.");
  }
  if (extension === ".pdf" && !body.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    throw new ValidationError("The uploaded .pdf file does not have a PDF header.");
  }
  if (extension !== ".pdf") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch {
      throw new ValidationError("Text proof files must contain valid UTF-8.");
    }
    if (body.includes(0)) throw new ValidationError("Text proof files cannot contain null bytes.");
  }
  return { filename, extension, mediaType, body };
}

function sendProof(request, response, proofDirectory, proof) {
  if (!/^[0-9a-f-]{36}\.(?:pdf|tex|md|txt)$/.test(proof.stored_name)) {
    throw new Error("Stored proof filename is invalid.");
  }
  const body = readFileSync(join(proofDirectory, proof.stored_name));
  response.statusCode = 200;
  response.setHeader("Content-Type", proof.media_type);
  response.setHeader("Content-Length", body.length);
  response.setHeader("Content-Disposition", contentDisposition(proof.filename));
  return response.end(request.method === "HEAD" ? undefined : body);
}

function contentDisposition(filename) {
  const extension = extname(filename).toLowerCase();
  const fallback = `proof${PROOF_TYPES[extension] ? extension : ""}`;
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function setHeaders(response, requestId, corsOrigin) {
  response.setHeader("X-Request-Id", requestId);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  response.setHeader("Cache-Control", "no-store");
  if (corsOrigin) {
    response.setHeader("Access-Control-Allow-Origin", corsOrigin);
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    response.setHeader("Vary", "Origin");
  }
}

function send(response, status, body) {
  const data = JSON.stringify(body);
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Content-Length", Buffer.byteLength(data));
  response.end(data);
}

function sendText(response, status, body, contentType) {
  response.statusCode = status;
  response.setHeader("Content-Type", contentType);
  response.setHeader("Content-Length", Buffer.byteLength(body));
  response.end(body);
}

function bearerToken(header) {
  const match = typeof header === "string" && header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

function clientIp(request, trustProxy) {
  if (trustProxy) {
    const value = request.headers["cf-connecting-ip"] || request.headers["x-forwarded-for"];
    if (typeof value === "string") return value.split(",")[0].trim();
  }
  return request.socket.remoteAddress ?? "unknown";
}

function allowRequest(store, key, limit) {
  const minute = Math.floor(Date.now() / 60_000);
  const current = store.get(key);
  if (!current || current.minute !== minute) {
    store.set(key, { minute, count: 1 });
    if (store.size > 10_000) {
      for (const [entryKey, value] of store) if (value.minute < minute) store.delete(entryKey);
    }
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}

function queryInteger(url, name, minimum, maximum, fallback) {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ValidationError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return parsed;
}
