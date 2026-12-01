// Collapsible outline (bookmarks) panel built from pdfDocument.getOutline() (§3).
import { useState } from "preact/hooks";
import { t } from "../app/i18n";
import type { OutlineNode } from "./viewer";
import { Icon } from "../app/Icon";

interface Props {
  nodes: OutlineNode[];
  onSelect(node: OutlineNode): void;
}

export function Outline({ nodes, onSelect }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const renderNodes = (list: OutlineNode[], level: number) => (
    <ul class="prOutline__list" role={level === 1 ? "tree" : "group"} aria-label={level === 1 ? t("pdf.outline", "Outline") : undefined}>
      {list.map((n) => {
        const hasKids = n.children.length > 0;
        const open = expanded.has(n.id);
        return (
          <li key={n.id} role="treeitem" aria-expanded={hasKids ? open : undefined} aria-level={level}>
            <div class="prOutline__row">
              {hasKids ? (
                <button
                  type="button"
                  class="prOutline__twisty"
                  aria-label={open ? t("pdf.outline.collapse", "Collapse") : t("pdf.outline.expand", "Expand")}
                  onClick={() => toggle(n.id)}
                >
                  <Icon name={open ? "chevron-down" : "chevron-right"} size="sm" />
                </button>
              ) : (
                <span class="prOutline__twisty" aria-hidden="true" />
              )}
              <button
                type="button"
                class="prOutline__title"
                style={{ fontWeight: n.bold ? "bold" : undefined, fontStyle: n.italic ? "italic" : undefined }}
                onClick={() => onSelect(n)}
              >
                {n.title}
              </button>
            </div>
            {hasKids && open && renderNodes(n.children, level + 1)}
          </li>
        );
      })}
    </ul>
  );

  if (nodes.length === 0) {
    return <p class="prOutline__empty">{t("pdf.outline.empty", "This PDF has no outline.")}</p>;
  }
  return <nav class="prOutline__nav">{renderNodes(nodes, 1)}</nav>;
}
