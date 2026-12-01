// Tiny label helpers shared by the Check and Draft runners and their panel views. Imports only types from the pure
// check/draft modules so the panel window stays light.
import type { LineRange } from "@pdf-reviewer/core";
import { t } from "../../app/i18n";
import type { Verdict } from "../check";
import type { Aspect } from "../draft";

export function verdictLabel(v: Verdict): string {
  switch (v) {
    case "addressed":
      return t("ai.check.verdict.addressed", "Addressed");
    case "partly":
      return t("ai.check.verdict.partly", "Partly addressed");
    case "not_addressed":
      return t("ai.check.verdict.notAddressed", "Not addressed");
    case "removed":
      return t("ai.check.verdict.removed", "Passage removed");
    case "unclear":
      return t("ai.check.verdict.unclear", "Unclear");
  }
}

export function aspectLabel(a: Aspect): string {
  switch (a) {
    case "typo":
      return t("ai.draft.aspect.typo", "Typos & grammar");
    case "consistency":
      return t("ai.draft.aspect.consistency", "Numbers & consistency");
    case "terminology":
      return t("ai.draft.aspect.terminology", "Terminology");
    case "clarity":
      return t("ai.draft.aspect.clarity", "Clarity");
  }
}

export function excerpt(s: string, max = 160): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1) + "…" : one;
}

export const rangeStr = (l: LineRange) => (l.end > l.start ? `${l.start}-${l.end}` : `${l.start}`);
