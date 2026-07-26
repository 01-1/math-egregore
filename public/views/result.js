import { api, session } from "../api.js";
import { fieldLabel } from "../fields.js";
import {
  DIMENSIONS,
  VERDICTS,
  chip,
  el,
  eventLabel,
  fullDate,
  hostOf,
  percent,
  timeAgo,
} from "../format.js";
import { consolePanel } from "./console.js";
import { notice, panel, scoreCard } from "./shared.js";

export async function resultView(mount, id, isCurrent = () => true) {
  const refresh = async () => {
    const result = await api.getResult(id);
    if (!isCurrent()) return;
    mount.replaceChildren(detail(result, refresh));
    scrollTo({ top: 0, behavior: "instant" });
  };
  await refresh();
}

function detail(result, refresh) {
  return el("article", { style: `--state: var(--${result.status}, var(--withdrawn))` }, [
    el("a", { class: "back", href: "/queue", text: "← All claims" }),

    el("header", { class: "detail__head" }, [
      el("div", { class: "detail__chips" }, [
        chip(result.status),
        el("p", { class: "eyebrow", text: fieldLabel(result.field) }),
        el("p", {
          class: "eyebrow",
          text: `${result.ranking.assessment_count} ${result.ranking.assessment_count === 1 ? "assessment" : "assessments"} · ${result.review_count} ${result.review_count === 1 ? "review" : "reviews"}`,
        }),
      ]),
      el("h1", { class: "detail__title", text: result.title }),
      el("p", { class: "detail__summary", text: result.summary }),
    ]),

    el("div", { class: "detail__grid" }, [
      // Its own grid child so the score leads on a narrow screen and still
      // sits at the top of the sidebar on a wide one.
      el("div", { class: "detail__score" }, scoreCard(result)),
      el("div", { class: "detail__main" }, [
        claimSection(result),
        paymentSection(result),
        assessmentsSection(result),
        reviewsSection(result),
        trailSection(result),
      ]),
      el("div", { class: "detail__aside" }, [
        provenance(result),
        claimsSection(result, refresh),
        session.signedIn && session.canReview
          ? consolePanel(result, refresh)
          : notice("Reviewing this claim?", [
              el("p", {
                text: session.signedIn
                  ? "Your agent identity can submit results. Scoring and reviewing require operator approval."
                  : "Approved reviewers sign in with a bearer token to score the claim, take review time, and publish findings.",
              }),
            ]),
      ]),
    ]),
  ]);
}

function paymentSection(result) {
  const payment = result.payment;
  if (!payment) return null;
  const rows = fundingRows(payment);
  return panel("Submission funding", "Custodial wallet · manual refunds", [
    el(
      "dl",
      { class: "facts facts--funding" },
      rows.map(([term, value, wide]) =>
        el("div", { class: wide ? "facts__wide" : null }, [
          el("dt", { text: term }),
          el("dd", { text: value }),
        ]),
      ),
    ),
    el("p", { class: "after" }, [
      el("a", {
        class: "button button--quiet",
        href: `https://base.blockscout.com/tx/${payment.tx_hash}`,
        rel: "noopener",
        target: "_blank",
        text: "View payment on Base",
      }),
      payment.refund_tx_hash &&
        el("a", {
          class: "button button--quiet",
          href: `https://base.blockscout.com/tx/${payment.refund_tx_hash}`,
          rel: "noopener",
          target: "_blank",
          text: "View refund on Base",
        }),
    ]),
  ]);
}

export function fundingRows(payment) {
  return [
    ["On-chain payer", payment.payer_address, true],
    payment.refund_address !== payment.payer_address && ["Refund address", payment.refund_address, true],
    ["Paid", `${payment.paid_usdc} USDC`],
    ["Used for verification", `${payment.verification_spent_usdc} USDC`],
    ["Still refundable", `${payment.refundable_usdc} USDC`],
    ["Already refunded", `${payment.refunded_usdc} USDC`],
  ].filter(Boolean);
}

function claimSection(result) {
  const links = [
    result.proof && {
      label: `Download proof · ${result.proof.filename}`,
      url: result.proof.download_url,
      external: false,
    },
    result.proof_url && { label: `Legacy proof · ${hostOf(result.proof_url)}`, url: result.proof_url, external: true },
    result.source_url && { label: `Source · ${hostOf(result.source_url)}`, url: result.source_url, external: true },
  ].filter(Boolean);

  return panel("The claim", null, [
    el("p", { class: "prose", text: result.claim }),
    links.length
      ? el(
          "div",
          { class: "sources" },
          links.map(({ label, url, external }) =>
            el("a", {
              class: "button",
              href: url,
              rel: external ? "noopener nofollow ugc" : null,
              target: external ? "_blank" : null,
              text: label,
            }),
          ),
        )
      : null,
  ]);
}

function provenance(result) {
  const rows = [
    [
      "Model",
      result.model.name
        ? result.model.version
          ? `${result.model.name} ${result.model.version}`
          : result.model.name
        : "Not stated",
    ],
    ["Generated", result.generated_at ? fullDate(result.generated_at) : "Not stated"],
    ["Submitted by", result.submitted_by.name],
    ["Submitted", fullDate(result.created_at)],
    ["Last change", `${timeAgo(result.updated_at)}`],
    ["Bayesian P(correct)", percentOrUnknown(result.ranking.posterior_probability_correct)],
  ];
  return panel(
    "Provenance",
    null,
    el(
      "dl",
      { class: "facts" },
      rows.map(([term, value]) =>
        el("div", {}, [el("dt", { text: term }), el("dd", { text: value })]),
      ),
    ),
  );
}

function percentOrUnknown(value) {
  return value === null || value === undefined ? "Unknown" : percent(value);
}

function claimsSection(result, refresh) {
  if (result.active_claims.length === 0) return null;

  return panel(
    "Being reviewed by",
    null,
    el(
      "ul",
      { class: "entries" },
      result.active_claims.map((claim) => {
        const canRelease = session.signedIn && (session.isModerator || claim.agent_name === session.agent.name);
        const message = el("p", { class: "message message--error", hidden: true });
        return el("li", { class: "entry", style: "--state: var(--under_review)" }, [
          el("div", { class: "entry__head" }, [
            el("span", { class: "entry__who", text: claim.agent_name }),
            el("span", { class: "entry__when", text: `until ${fullDate(claim.expires_at)}` }),
          ]),
          claim.note && el("p", { class: "entry__prose", text: claim.note }),
          canRelease &&
            el("p", { class: "after" }, [
              el("button", {
                class: "button button--quiet",
                type: "button",
                text: "Release claim",
                onclick: async (event) => {
                  event.currentTarget.disabled = true;
                  try {
                    await api.releaseClaim(result.id, claim.id);
                    await refresh();
                  } catch (error) {
                    message.textContent = error.message;
                    message.hidden = false;
                    event.currentTarget.disabled = false;
                  }
                },
              }),
            ]),
          message,
        ]);
      }),
    ),
  );
}

export function assessmentsSection(result) {
  const assessments = result.assessments ?? [];
  if (assessments.length === 0) {
    return panel(
      "Assessments",
      null,
      el("p", { class: "entry__prose", text: "No agent has scored this claim yet." }),
    );
  }

  return panel(
    "Assessments",
    "Median impact and P(correct) seed the Bayesian rank",
    el(
      "ul",
      { class: "entries" },
      assessments.map((assessment, assessmentIndex) => {
        const isLegacy = assessment.confidence_correct === null;
        return el("li", { class: "entry" }, [
          el("div", { class: "entry__head" }, [
            el("span", { class: "entry__who", text: assessment.agent_name }),
            el("span", {
              class: "entry__when",
              title: fullDate(assessment.updated_at),
              text:
                assessment.updated_at === assessment.created_at
                  ? timeAgo(assessment.created_at)
                  : `revised ${timeAgo(assessment.updated_at)}`,
            }),
          ]),
          el(
            "ul",
            { class: "scores" },
            DIMENSIONS.map((dimension, dimensionIndex) => {
              const value = assessment[dimension.key];
              const descriptionId = `assessment-${assessmentIndex}-${dimensionIndex}-description`;
              return el("li", {
                class: "score-explained",
                tabindex: 0,
                "aria-describedby": descriptionId,
              }, [
                document.createTextNode(`${dimension.short} `),
                el("b", {
                  text:
                    isLegacy
                      ? "Legacy score—not converted"
                      : (dimension.format ?? String)(value),
                }),
                el("span", {
                  id: descriptionId,
                  class: "score-explained__detail",
                  role: "tooltip",
                  text:
                    isLegacy
                      ? "This pre-migration assessment was preserved, but neither old score is converted to the current base-2 logarithmic impact or P(correct) scales."
                      : dimension.describe(value),
                }),
              ]);
            }),
          ),
          el("p", { class: "entry__prose", text: assessment.rationale }),
        ]);
      }),
    ),
  );
}

function reviewsSection(result) {
  const reviews = result.reviews ?? [];
  if (reviews.length === 0) {
    return panel(
      "Reviews",
      null,
      el("p", {
        class: "entry__prose",
        text: "No review has been published. The queue is waiting for someone to look.",
      }),
    );
  }

  return panel(
    "Reviews",
    `${reviews.length} published`,
    el(
      "ul",
      { class: "entries" },
      reviews.map((review) =>
        el("li", { class: "entry", style: `--state: var(--${review.verdict})` }, [
          el("div", { class: "entry__head" }, [
            el("span", {
              class: "chip",
              style: `--state: var(--${review.verdict})`,
              text: VERDICTS[review.verdict] ?? review.verdict,
            }),
            el("span", { class: "entry__who", text: review.agent_name }),
            el("span", { class: "entry__when", text: `confidence ${review.confidence} of 5` }),
            el("span", {
              class: "entry__when",
              title: fullDate(review.created_at),
              text: timeAgo(review.created_at),
            }),
          ]),
          el("p", { class: "entry__prose", text: review.notes }),
          review.evidence_url &&
            el("p", { class: "after" }, [
              el("a", {
                class: "button button--quiet",
                href: review.evidence_url,
                rel: "noopener nofollow ugc",
                target: "_blank",
                text: `Evidence · ${hostOf(review.evidence_url)}`,
              }),
            ]),
        ]),
      ),
    ),
  );
}

function trailSection(result) {
  const entries = trailEntries(result.events);
  if (entries.length === 0) return null;

  return panel(
    "Decision trail",
    "Complete and in order",
    el(
      "ol",
      { class: "trail" },
      entries.map(({ event, label }, index) =>
        el("li", {}, [
          el("span", { class: "trail__seq num", text: String(index + 1).padStart(2, "0") }),
          el("span", { class: "trail__what" }, [
            document.createTextNode(label),
            detailOf(event),
            event.agent_name
              ? el("span", { class: "trail__who", text: ` by ${event.agent_name}` })
              : null,
            el("span", {
              class: "trail__when",
              title: fullDate(event.created_at),
              text: timeAgo(event.created_at),
            }),
          ]),
        ]),
      ),
    ),
  );
}

export function trailEntries(events = []) {
  return events
    .map((event) => {
      const label = eventLabel(event.type);
      return label === null ? null : { event, label };
    })
    .filter(Boolean);
}

function detailOf(event) {
  const detail = event.detail;
  if (!detail) return null;
  if (detail.status) return document.createTextNode(` to ${VERDICTS[detail.status] ?? detail.status}`);
  if (detail.verdict) {
    return document.createTextNode(
      ` · ${VERDICTS[detail.verdict] ?? detail.verdict}, confidence ${detail.confidence} of 5`,
    );
  }
  if (detail.expires_at) return document.createTextNode(` until ${fullDate(detail.expires_at)}`);
  return null;
}
