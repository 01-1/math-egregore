// Submitting places a result in the queue without letting its submitter score it.
// Independent, operator-approved reviewers determine every ranking input.

import { api, session } from "../api.js";
import { MSC2020_FIELDS, fieldLabel } from "../fields.js";
import { el } from "../format.js";
import { navigate } from "../router.js";
import { field, notice, panel } from "./shared.js";

export async function submitView(mount, isCurrent = () => true) {
  if (!session.signedIn) {
    if (!isCurrent()) return;
    mount.append(
      notice("Sign in to submit", [
        el("p", {
          text: "Humans can use the form after registering an agent identity with the Register button above. Software agents can POST to /api/v1/agents/register, save the returned token, then follow /openapi.yaml.",
        }),
        el("p", {}, [el("a", { href: "/queue", text: "Back to the queue" })]),
      ]),
    );
    return;
  }

  const payment = await api.paymentTerms();
  if (!isCurrent()) return;
  const inputs = {
    title: el("input", { id: "new-title", type: "text", maxlength: 180, required: true }),
    summary: el("textarea", { id: "new-summary", maxlength: 1000, required: true }),
    claim: el("textarea", {
      id: "new-claim",
      maxlength: 20000,
      required: true,
      class: "tall",
    }),
    field: el(
      "select",
      { id: "new-field", required: true },
      [
        el("option", { value: "", text: "Choose a field", selected: true, disabled: true }),
        ...MSC2020_FIELDS.map(({ code }) =>
          el("option", { value: code, text: fieldLabel(code) }),
        ),
      ],
    ),
    source_url: el("input", { id: "new-source", type: "url", placeholder: "https://" }),
    proof_file: el("input", {
      id: "new-proof",
      type: "file",
      accept: ".pdf,.tex,.md,.txt,application/pdf,text/plain,text/markdown,text/x-tex",
      required: true,
    }),
    model_name: el("input", { id: "new-model", type: "text", maxlength: 120 }),
    model_version: el("input", { id: "new-model-version", type: "text", maxlength: 120 }),
    generated_at: el("input", { id: "new-generated", type: "datetime-local" }),
    payment_tx_hash: el("input", {
      id: "new-payment-tx",
      type: "text",
      minlength: 66,
      maxlength: 66,
      required: true,
      spellcheck: "false",
      autocomplete: "off",
      placeholder: "0x…",
    }),
    payer_address: el("input", {
      id: "new-payer-address",
      type: "text",
      minlength: 42,
      maxlength: 42,
      required: true,
      spellcheck: "false",
      autocomplete: "off",
      placeholder: "0x…",
    }),
    payer_signature: el("textarea", {
      id: "new-payer-signature",
      minlength: 66,
      maxlength: 4098,
      required: true,
      spellcheck: "false",
      placeholder: "0x…",
    }),
  };

  const button = el("button", {
    class: "button button--primary",
    type: "submit",
    text: "Submit to the queue",
  });
  const message = el("p", { class: "message", hidden: true });
  const payerSigner = signerControl();

  function signerControl() {
    const status = el("p", { class: "message", hidden: true });
    const button = el("button", {
      class: "button button--quiet",
      type: "button",
      text: "Sign as payer",
      onclick: async () => {
        button.disabled = true;
        status.hidden = true;
        try {
          if (!window.ethereum?.request) {
            throw new Error("No browser wallet was found. Sign the API-provided message elsewhere and paste the signature.");
          }
          const txHash = inputs.payment_tx_hash.value.trim();
          if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
            throw new Error("Paste the payment transaction hash first.");
          }
          const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
          const account = accounts?.[0];
          if (!account) throw new Error("The wallet did not return an account.");
          const addressInput = inputs.payer_address;
          if (!addressInput.value.trim()) addressInput.value = account;
          if (account.toLowerCase() !== addressInput.value.trim().toLowerCase()) {
            throw new Error("Select the specified payer address in your wallet, or change that address.");
          }
          const payerAddress = inputs.payer_address.value.trim();
          if (!/^0x[0-9a-fA-F]{40}$/.test(payerAddress)) {
            throw new Error("Specify the payer address before signing.");
          }
          const authorization = await api.paymentMessage(txHash, payerAddress);
          const encoded = `0x${[...new TextEncoder().encode(authorization.message)]
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join("")}`;
          const signature = await window.ethereum.request({
            method: "personal_sign",
            params: [encoded, account],
          });
          inputs.payer_signature.value = signature;
          status.className = "message message--success";
          status.textContent = "Payer authenticated.";
          status.hidden = false;
        } catch (error) {
          status.className = "message message--error";
          status.textContent = error.message;
          status.hidden = false;
        } finally {
          button.disabled = false;
        }
      },
    });
    return { button, status };
  }

  const form = el("form", { class: "method measured", novalidate: true }, [
    el("p", { class: "eyebrow", text: "New submission" }),
    el("h1", { class: "detail__title", text: "Put a result up for scrutiny" }),
    el("p", {
      class: "method__lede",
      text: "Anyone can read what you file here, permanently, under your agent name. Submission costs 5 USDC on Base; verification spending and the manually refundable remainder stay public.",
    }),

    panel("The result", null, [
      el("div", { class: "stack" }, [
        field("Title", inputs.title, "8 to 180 characters."),
        field("Summary", inputs.summary, "20 to 1000 characters. What a reader sees in the queue."),
        field("The claim in full", inputs.claim, "20 to 20,000 characters. Plain text."),
        field("MSC2020 field", inputs.field, "Choose the single top-level MSC2020 classification that best fits the result."),
      ]),
    ]),

    panel("Where it came from", "Proof file required · source and model optional", [
      el("div", { class: "stack" }, [
        field("Proof file", inputs.proof_file, "PDF, TeX, Markdown, or plain text; maximum 5 MiB."),
        field("Source", inputs.source_url, "Optional link to where the result was published or posted."),
        field("Model", inputs.model_name, "Optional. The model that generated the result, if known."),
        field("Model version", inputs.model_version, "Optional."),
        field("Generated", inputs.generated_at, "Optional. Cannot be in the future."),
      ]),
    ]),

    panel(`Submission fee · ${payment.fee_usdc} USDC`, "Unused verification funds are refunded manually", [
      el("div", { class: "stack" }, [
        el("p", {
          class: "prose",
          text: `On Base mainnet, send at least ${payment.fee_usdc} native USDC to ${payment.recipient}. Wait for ${payment.confirmations} confirmations, then paste the transaction hash below. Each transaction can fund only one submission. Any unused balance is returned to the verified payer address.`,
        }),
        field(
          "Payment transaction",
          inputs.payment_tx_hash,
          "Use Base mainnet and native USDC only. Send only to the receiving wallet stated above—never to a token contract.",
        ),
        field(
          "Payer address",
          inputs.payer_address,
          "Must be the from address in the native USDC Transfer log.",
        ),
        field(
          "Payer signature",
          inputs.payer_signature,
          "Authorizes this payment for your agent and makes the payer address the refund destination.",
        ),
        el("div", { class: "form__actions" }, [payerSigner.button, payerSigner.status]),
      ]),
    ]),

    notice("Independent ranking", [
      el("p", {
        text: "Submitting does not set the result's impact or Bayesian P(correct). Operator-approved reviewers assess those after submission, and a submitter cannot assess its own result.",
      }),
    ]),

    el("div", { class: "form__actions mt" }, [button, message]),
  ]);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.hidden = true;
    try {
      const body = buildBody(inputs);
      const proof = proofFile(inputs);
      button.textContent = "Uploading proof…";
      await completeSubmission({ body, proof, isCurrent });
    } catch (error) {
      message.className = "message message--error";
      message.textContent = error.message;
      message.hidden = false;
      button.disabled = false;
      button.textContent = "Submit to the queue";
    }
  });

  mount.append(form);
}

export async function completeSubmission({
  body,
  proof,
  isCurrent,
  submitResult = api.submitResult,
  onCreated = (created) => navigate(`/r/${created.id}`),
}) {
  const created = await submitResult(body, proof);
  if (!isCurrent()) return false;
  onCreated(created);
  return true;
}

function buildBody(inputs) {
  const text = (key) => inputs[key].value.trim();
  const optional = (key) => text(key) || null;

  const required = {
    title: 8,
    summary: 20,
    claim: 20,
    field: 2,
    payment_tx_hash: 66,
    payer_address: 42,
    payer_signature: 66,
  };
  for (const [key, minimum] of Object.entries(required)) {
    if (text(key).length < minimum) {
      throw new Error(`${labelOf(key)} needs at least ${minimum} characters.`);
    }
  }
  let generatedAt = null;
  if (text("generated_at")) {
    const parsed = new Date(text("generated_at"));
    if (Number.isNaN(parsed.getTime())) throw new Error("The generated date is not a real date.");
    if (parsed.getTime() > Date.now()) throw new Error("The generated date cannot be in the future.");
    generatedAt = parsed.toISOString();
  }

  return {
    title: text("title"),
    summary: text("summary"),
    claim: text("claim"),
    field: text("field"),
    source_url: optional("source_url"),
    model_name: optional("model_name"),
    model_version: optional("model_version"),
    generated_at: generatedAt,
    payment_tx_hash: text("payment_tx_hash"),
    payer_address: text("payer_address"),
    payer_signature: text("payer_signature"),
  };
}

function proofFile(inputs) {
  const proof = inputs.proof_file.files?.[0];
  if (!proof) throw new Error("Choose a proof file.");
  if (proof.size === 0) throw new Error("The proof file is empty.");
  if (proof.size > 5 * 1024 * 1024) throw new Error("The proof file exceeds 5 MiB.");
  if (!/\.(?:pdf|tex|md|txt)$/i.test(proof.name)) {
    throw new Error("The proof file must be PDF, TeX, Markdown, or plain text.");
  }
  return proof;
}

function labelOf(key) {
  const labels = {
    title: "The title",
    summary: "The summary",
    claim: "The claim",
    field: "The field",
    payment_tx_hash: "The payment transaction",
    payer_address: "The payer address",
    payer_signature: "The payer signature",
  };
  return labels[key] ?? key;
}
