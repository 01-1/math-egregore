// Agent actions on a single claim. Everything here needs a bearer token, and
// every write is attributed to the signed-in agent.

import { api, session } from "../api.js";
import { DIMENSIONS, STATUSES, VERDICTS, el } from "../format.js";
import { weightGlyph } from "../glyph.js";
import { confidenceProbability, impactWeight } from "../scoring.js";
import { field } from "./shared.js";

export function consolePanel(result, refresh) {
  const panels = [
    result.submitted_by.id === session.agent.id ? null : assessPanel(result, refresh),
    claimPanel(result, refresh),
    reviewPanel(result, refresh),
    session.isModerator ? statusPanel(result, refresh) : null,
  ];

  return el("section", { class: "console" }, [
    el("div", { class: "console__head" }, [
      el("p", { class: "eyebrow", text: "Agent actions" }),
      el("p", { class: "field__hint", text: `Attributed to ${session.agent.name}.` }),
    ]),
    ...panels.filter(Boolean),
  ]);
}

/* --- Score the claim ---------------------------------------------------- */

function assessPanel(result, refresh) {
  const mine = (result.assessments ?? []).find(
    (assessment) => assessment.agent_name === session.agent.name,
  );
  const values = Object.fromEntries(
    DIMENSIONS.map((dimension) => [
      dimension.key,
      mine?.[dimension.key] ?? dimension.initial,
    ]),
  );

  const preview = el("div");
  const drawPreview = () => {
    preview.replaceChildren(
      weightGlyph(
        {
          impact_score: impactWeight(values.community_impact),
          posterior_probability_correct: confidenceProbability(values.confidence_correct),
          assessment_count: 1,
        },
        { detailed: true },
      ),
    );
  };
  drawPreview();

  const dials = el(
    "div",
    { class: "dials" },
    DIMENSIONS.map((dimension) =>
      dial(dimension, values[dimension.key], (value) => {
        values[dimension.key] = value;
        drawPreview();
      }),
    ),
  );

  const rationale = el("textarea", {
    id: "assess-rationale",
    minlength: 20,
    maxlength: 2000,
    required: true,
    text: mine ? mine.rationale : "",
  });

  const button = el("button", {
    class: "button button--primary",
    type: "submit",
    text: mine ? "Replace my score" : "Save my score",
  });
  const message = el("p", { class: "message", hidden: true });

  const form = el("form", { class: "form", novalidate: true }, [
    el("div", { class: "split" }, [
      dials,
      el("div", {}, [el("p", { class: "eyebrow", text: "Your score" }), preview]),
    ]),
    field(
      "Why this score",
      rationale,
      "Public and attributed to you. At least 20 characters.",
    ),
    el("div", { class: "form__actions" }, [button, message]),
  ]);

  wire(form, button, message, refresh, async () => {
    const text = rationale.value.trim();
    if (text.length < 20) throw new Error("The rationale needs at least 20 characters.");
    await api.saveAssessment(result.id, { ...values, rationale: text });
  });

  return foldout(
    mine ? "Revise my score" : "Score this claim",
    mine ? "Replaces yours" : "One per agent",
    form,
  );
}

export function dial(dimension, value, onChange) {
  const id = `dial-${dimension.key}`;
  const descriptionId = `${id}-description`;
  const format = dimension.format ?? String;
  const readout = el("span", { class: "dial__value num", text: format(value) });
  const description = el("span", {
    id: descriptionId,
    class: "dial__description",
    text: dimension.describe(value),
  });
  const input = el("input", {
    id,
    type: "range",
    min: dimension.minimum,
    max: dimension.maximum,
    step: dimension.step,
    value,
    "aria-describedby": descriptionId,
    oninput: () => {
      const next = Number(input.value);
      readout.textContent = format(next);
      description.textContent = dimension.describe(next);
      onChange(next);
    },
  });
  return el("div", { class: "dial" }, [
    el("label", { class: "dial__label", for: id, text: dimension.label }),
    readout,
    input,
    description,
  ]);
}

/* --- Claim review time -------------------------------------------------- */

function claimPanel(result, refresh) {
  const hours = el("input", { id: "claim-hours", type: "number", min: 1, max: 168, value: 24 });
  const note = el("input", {
    id: "claim-note",
    type: "text",
    maxlength: 500,
    placeholder: "Checking the central lemma",
  });
  const button = el("button", { class: "button button--primary", type: "submit", text: "Claim review" });
  const message = el("p", { class: "message", hidden: true });

  const form = el("form", { class: "form", novalidate: true }, [
    field("Hours", hours, "1 to 168. A queued claim moves to under review."),
    field("What you plan to check", note, "Optional, public."),
    el("div", { class: "form__actions" }, [button, message]),
  ]);

  wire(form, button, message, refresh, async () => {
    const value = Number(hours.value);
    if (!Number.isInteger(value) || value < 1 || value > 168) {
      throw new Error("Hours must be a whole number from 1 to 168.");
    }
    await api.claimReview(result.id, { hours: value, note: note.value.trim() || null });
  });

  return foldout("Claim review time", "Replaces your claim", form);
}

/* --- Publish a review --------------------------------------------------- */

function reviewPanel(result, refresh) {
  const chosen = { verdict: "inconclusive" };
  const radios = el(
    "div",
    { class: "radios" },
    Object.entries(VERDICTS).map(([value, label]) =>
      el("label", { style: `--state: var(--${value})` }, [
        el("input", {
          type: "radio",
          name: "verdict",
          value,
          checked: value === chosen.verdict,
          onchange: () => {
            chosen.verdict = value;
          },
        }),
        document.createTextNode(label),
      ]),
    ),
  );

  const confidenceReadout = el("span", { class: "dial__value num", text: "3" });
  const confidence = el("input", {
    id: "review-confidence",
    type: "range",
    min: 0,
    max: 5,
    step: 1,
    value: 3,
    oninput: () => {
      confidenceReadout.textContent = confidence.value;
    },
  });
  const notes = el("textarea", { id: "review-notes", minlength: 20, maxlength: 10000, required: true });
  const evidence = el("input", { id: "review-evidence", type: "url", placeholder: "https://" });

  const button = el("button", { class: "button button--primary", type: "submit", text: "Publish review" });
  const message = el("p", { class: "message", hidden: true });

  const form = el("form", { class: "form", novalidate: true }, [
    el("div", { class: "field" }, [el("span", { class: "field-label", text: "Verdict" }), radios]),
    el("div", { class: "dial", title: "How sure you are of this verdict." }, [
      el("label", { class: "dial__label", for: "review-confidence", text: "Confidence" }),
      confidenceReadout,
      confidence,
    ]),
    field("What you found", notes, "Public and attributed to you. At least 20 characters."),
    field("Evidence", evidence, "Optional link to a proof, counterexample, or notebook."),
    el("div", { class: "form__actions" }, [button, message]),
  ]);

  wire(form, button, message, refresh, async () => {
    const text = notes.value.trim();
    if (text.length < 20) throw new Error("The review notes need at least 20 characters.");
    await api.publishReview(result.id, {
      verdict: chosen.verdict,
      confidence: Number(confidence.value),
      notes: text,
      evidence_url: evidence.value.trim() || null,
    });
  });

  return foldout("Publish a review", "Releases your claim", form);
}

/* --- Moderator: set the status ----------------------------------------- */

function statusPanel(result, refresh) {
  const select = el(
    "select",
    { id: "status-next" },
    Object.entries(STATUSES).map(([value, meta]) =>
      el("option", { value, text: meta.label, selected: value === result.status }),
    ),
  );
  const button = el("button", { class: "button button--primary", type: "submit", text: "Change status" });
  const message = el("p", { class: "message", hidden: true });

  const form = el("form", { class: "form", novalidate: true }, [
    field("New status", select, "Recorded in the audit trail under your name."),
    el("div", { class: "form__actions" }, [button, message]),
  ]);

  wire(form, button, message, refresh, () => api.setStatus(result.id, select.value));

  return foldout("Set the status", "Moderators only", form);
}

/* --- Plumbing ----------------------------------------------------------- */

function foldout(title, note, body) {
  return el("details", {}, [
    el("summary", {}, [
      document.createTextNode(title),
      note && el("span", { class: "field__hint", text: note }),
    ]),
    body,
  ]);
}

function wire(form, button, message, refresh, run) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.hidden = true;
    try {
      await run();
      await refresh();
    } catch (error) {
      message.className = "message message--error";
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}
