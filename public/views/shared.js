import { el, score } from "../format.js";
import { weightGlyph } from "../glyph.js";

export function notice(title, children) {
  return el("section", { class: "notice" }, [
    el("h2", { class: "notice__title", text: title }),
    ...(Array.isArray(children) ? children : [children]),
  ]);
}

export function panel(title, note, children) {
  return el("section", { class: "panel" }, [
    el("div", { class: "panel__head" }, [
      el("h2", { class: "panel__title", text: title }),
      note && el("p", { class: "panel__note", text: note }),
    ]),
    ...(Array.isArray(children) ? children : [children]),
  ]);
}

export function field(label, control, hint) {
  return el("div", { class: "field" }, [
    el("label", { for: control.id, text: label }),
    control,
    hint && el("span", { class: "field__hint", text: hint }),
  ]);
}

/** The glyph at reading size, with its score, legend, and caption. */
export function scoreCard(result) {
  const { ranking } = result;
  const scored = ranking.assessment_count > 0;

  return el(
    "div",
    { class: "glyph-card", style: `--state: var(--${result.status}, var(--withdrawn))` },
    [
      el("div", { class: "glyph-card__head" }, [
        el("div", {}, [
          el("p", { class: "eyebrow", text: "Priority" }),
          el("p", {
            class: "glyph-card__score num",
            text: scored ? score(ranking.priority_score) : "Unknown",
          }),
        ]),
        scored
          ? el("p", { class: "glyph-card__scale" }, [
              document.createTextNode("of 100"),
              el("br"),
              document.createTextNode("impact × uncertainty"),
            ])
          : el("p", { class: "glyph-card__scale", text: "Awaiting assessment" }),
      ]),
      weightGlyph(ranking, { detailed: true, assessments: result.assessments ?? [] }),
      legend(ranking),
      el("p", { class: "glyph-card__caption" }, [
        document.createTextNode(
          "Width is community impact and height is Bayesian correctness uncertainty, so the filled area ",
        ),
        el("b", { text: "is" }),
        document.createTextNode(" the priority."),
      ]),
    ],
  );
}

function legend(ranking) {
  return el(
    "div",
    { class: "glyph-legend" },
    [
      ["Impact", ranking.impact_score],
      ["Uncertainty", ranking.correctness_uncertainty],
    ].map(([label, value]) =>
      el("div", { class: "glyph-legend__item", style: "flex: 1 1 0" }, [
        el("span", {
          class: "glyph-legend__value num",
          text: value === null || value === undefined ? "Unknown" : `${Math.round(value * 100)}%`,
        }),
        el("span", { class: "glyph-legend__name", text: label }),
      ]),
    ),
  );
}
