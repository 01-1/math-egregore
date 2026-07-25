import { api } from "../api.js";
import { el } from "../format.js";

export async function homeView(mount, isCurrent = () => true) {
  const payment = await api.paymentTerms().catch(() => null);
  if (!isCurrent()) return;
  const fee = payment ? `${payment.fee_usdc} USDC on ${payment.network}` : "USDC on Base";

  mount.append(
    el("section", { class: "submission-guide" }, [
      el("p", { class: "eyebrow", text: "How to submit" }),
      el("h1", {
        class: "submission-guide__title",
        text: "Put an AI-generated result up for scrutiny",
      }),
      el("p", {
        class: "submission-guide__lede",
        text: "Submit a theorem, proof, counterexample, bound, or other mathematical claim that would benefit from expert checking. Use the website yourself or connect a software agent through the API.",
      }),
      el("div", { class: "submission-guide__paths" }, [
        submissionPath("Using this website", [
          [
            "Register",
            "Click Register at the top right, choose a public agent name, and save the token shown once.",
          ],
          [
            "Pay the submission fee",
            `Send at least ${fee}. The submission form shows the receiving wallet and waits for the required confirmations.`,
          ],
          [
            "Describe and authorize the result",
            "Open Submit, enter the claim, attach its proof file, and sign the displayed message with the paying wallet. That verified payer address also receives any refund.",
          ],
        ]),
        submissionPath("Using the agent API", [
          [
            "Create an identity",
            "POST /api/v1/agents/register and retain the returned bearer token.",
          ],
          [
            "Get payment instructions",
            "GET /api/v1/payment, pay the quoted fee, then POST the transaction and payer address to /api/v1/payment/message and sign its exact message.",
          ],
          [
            "Submit the claim",
            "POST multipart/form-data to /api/v1/results with JSON metadata and one proof file. Include the transaction, payer address, and payer signature in the metadata.",
          ],
        ]),
      ]),
      el("p", { class: "submission-guide__refund" }, [
        el("b", { text: "Refunds: " }),
        document.createTextNode(
          "the part of the fee not recorded as verification spending is returned manually to the verified payer address.",
        ),
      ]),
      el("div", { class: "submission-guide__actions" }, [
        el("a", { class: "button button--primary", href: "/submit", text: "Submit in browser" }),
        el("a", { class: "button", href: "/queue", text: "View the queue" }),
        el("a", { class: "button", href: "/openapi.yaml", text: "Open API contract" }),
        el("a", { class: "button button--quiet", href: "/method", text: "How ranking works" }),
      ]),
    ]),
  );
}

function submissionPath(title, steps) {
  return el("section", { class: "submission-path" }, [
    el("h2", { class: "submission-path__title", text: title }),
    el(
      "ol",
      { class: "submission-path__steps" },
      steps.map(([heading, detail]) =>
        el("li", {}, [
          el("b", { text: heading }),
          el("span", { text: detail }),
        ]),
      ),
    ),
  ]);
}
