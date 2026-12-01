// Help ▸ LaTeX add-on (§10): what reviewable.sty and reviewable-merge do, where to get them. Informational only;
// the app works the same without them. Links go to the published archive and the docs (absolute URLs, so they
// also work in the desktop app, whose page is not served from Pages).
import { t } from "../app/i18n";
import { openDialog } from "../notes/dialog";
import "./latex.css";

const STY_ZIP = "https://isaack.dev/pdf-reviewer/latex/latest.zip";
const STY_DOCS = "https://github.com/Isaac-Kwon/pdf-reviewer/tree/main/latex/reviewable#readme";
const MERGE_DOCS = "https://github.com/Isaac-Kwon/pdf-reviewer/tree/main/packages/merge#readme";

const ext = { target: "_blank", rel: "noopener noreferrer", class: "about-link" } as const;

export function openLatexAddon(): Promise<null | true> {
  return openDialog<true>(
    t("latex.title", "LaTeX add-on"),
    (close) => (
      <>
        <div class="dlg-body latex-addon" data-testid="latex-addon">
          <p>{t("latex.intro", "If your PDF is built with LaTeX, two optional tools connect the review to your .tex sources.")}</p>

          <h3 class="about-h">reviewable.sty</h3>
          <p>
            {t(
              "latex.styBody",
              "Load the package and build as usual. Quotes then carry the source file and lines, without a separate SyncTeX file. The PDF looks exactly the same.",
            )}
          </p>
          <pre class="latex-code">
            <code>\usepackage{"{reviewable}"}</code>
          </pre>
          <p class="latex-links">
            <a {...ext} href={STY_ZIP} data-testid="latex-sty-zip">
              {t("latex.download", "Download (latest.zip)")}
            </a>
            <a {...ext} href={STY_DOCS}>
              {t("latex.docs", "Documentation")}
            </a>
          </p>

          <h3 class="about-h">reviewable-merge</h3>
          <p>{t("latex.mergeBody", "Puts the comments of a saved review (.md) into your .tex files as % comments, above the quoted lines. --remove takes them out again.")}</p>
          <pre class="latex-code">
            <code>npx reviewable-merge review.md --main main.tex</code>
          </pre>
          <p class="latex-links">
            <a {...ext} href={MERGE_DOCS}>
              {t("latex.docs", "Documentation")}
            </a>
          </p>

          <p class="dlg-note">
            {t("latex.optional", "Both are optional. Without them, PDF Reviewer works the same, and {menu} also gives quotes their source lines.", {
              menu: `${t("menu.file", "File")} ▸ ${t("menu.addSynctex", "Add .synctex.gz…")}`,
            })}
          </p>
        </div>
        <div class="dlg-actions">
          <button type="button" class="btn btn--primary" data-autofocus="" onClick={() => close(true)}>
            {t("common.close", "Close")}
          </button>
        </div>
      </>
    ),
    { medium: true },
  );
}
