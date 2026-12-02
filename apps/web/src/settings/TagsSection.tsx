// Settings ▸ Tags: review tags such as [Delete] or [Question] (notes/tags.ts). Starts from the template of the UI
// language; every edit stores the whole list (Reset goes back to the template). Changes apply immediately.
import { useEffect, useRef } from "preact/hooks";
import { t } from "../app/i18n";
import { IconButton } from "../app/IconButton";
import { tagList, resetTags, saveTags } from "../notes/tagStore";
import { TAG_COLORS, TAG_MAX, TAG_PRESET_CSS, cleanTagLabel, tagCss, typedTagLabel, type TagColor, type TagDef, type TagStyle } from "../notes/tags";
import { settings, updateSettings } from "./store";
import { settingsSectionRequest } from "./UpdatesSection";
import { isMac } from "../notes/keys";

export function tagColorLabel(c: TagColor): string {
  switch (c) {
    case "red":
      return t("tags.color.red", "Red");
    case "orange":
      return t("tags.color.orange", "Orange");
    case "amber":
      return t("tags.color.amber", "Yellow");
    case "green":
      return t("tags.color.green", "Green");
    case "teal":
      return t("tags.color.teal", "Teal");
    case "blue":
      return t("tags.color.blue", "Blue");
    case "purple":
      return t("tags.color.purple", "Purple");
    case "pink":
      return t("tags.color.pink", "Pink");
    default:
      return t("tags.color.gray", "Gray");
  }
}

/** A tag drawn the way the Formatted editor draws it. */
export function TagChip(props: { tag: TagDef; class?: string }) {
  const { tag } = props;
  const label = tag.label.trim() || "…";
  const cls = tag.style === "text" ? "tag-chip tag-chip--text" : "tag-chip";
  return (
    <span class={props.class ? `${cls} ${props.class}` : cls} style={{ "--tag-c": tagCss(tag.color) }}>
      {tag.style === "text" ? `[${label}]` : label}
    </span>
  );
}

const isPreset = (c: string): c is TagColor => (TAG_COLORS as readonly string[]).includes(c);
/** Next unused preset colour for a new tag. */
function nextColor(list: readonly TagDef[]): TagColor {
  return TAG_COLORS.find((c) => !list.some((x) => x.color === c)) ?? "gray";
}

export function TagsSection() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (settingsSectionRequest.peek() !== "tags") return;
    settingsSectionRequest.value = null;
    // After the dialog's own autofocus.
    const id = setTimeout(() => {
      ref.current?.scrollIntoView({ block: "start" });
      ref.current?.querySelector<HTMLInputElement>("input.field")?.focus({ preventScroll: true });
    }, 30);
    return () => clearTimeout(id);
  }, []);
  const s = settings.value;
  const list = tagList.value;
  const update = (i: number, patch: Partial<TagDef>) => saveTags(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) => {
    const next = [...list];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    saveTags(next);
  };
  return (
    <section ref={ref} class="set-section" aria-labelledby="set-h-tags" data-testid="set-tags">
      <h3 class="set-heading" id="set-h-tags">
        {t("tags.title", "Tags")}
      </h3>
      <p class="set-hint set-hint--block">
        {t(
          "tags.hint",
          "Write a tag in brackets, such as [Question], and Formatted mode and the full view show it in its colour. The saved review keeps the plain text.",
        )}{" "}
        {t("tags.keysHint", "{mod}+1–9 or {alt}+1–9 insert the first nine tags, in this order.", {
          mod: isMac() ? "Cmd" : "Ctrl",
          alt: isMac() ? "Option" : "Alt",
        })}
      </p>
      <div class="set-row">
        <div class="set-text">
          <label for="set-tags-on">{t("tags.enabled", "Highlight tags")}</label>
        </div>
        <div class="set-control">
          <input
            id="set-tags-on"
            class="switch"
            type="checkbox"
            role="switch"
            data-testid="set-tags-on"
            checked={s.tagsEnabled}
            onChange={(e) => updateSettings({ tagsEnabled: (e.currentTarget as HTMLInputElement).checked })}
          />
        </div>
      </div>
      <div class="set-row">
        <div class="set-text">
          <label for="set-tags-toolbar">{t("tags.toolbar", "Tag buttons in the formatting toolbar")}</label>
        </div>
        <div class="set-control">
          <input
            id="set-tags-toolbar"
            class="switch"
            type="checkbox"
            role="switch"
            data-testid="set-tags-toolbar"
            checked={s.tagsInToolbar}
            onChange={(e) => updateSettings({ tagsInToolbar: (e.currentTarget as HTMLInputElement).checked })}
          />
        </div>
      </div>
      <ul class="tag-list" data-testid="set-tag-list">
        {list.map((tag, i) => {
          const n = i + 1;
          return (
            <li class="tag-row" key={i} data-testid="set-tag-row">
              <span class="tag-row__preview" aria-hidden="true">
                <TagChip tag={tag} />
              </span>
              <input
                class="field"
                type="text"
                data-testid="set-tag-label"
                aria-label={t("tags.labelN", "Tag {n} text", { n })}
                placeholder={t("tags.labelPlaceholder", "Tag text")}
                maxLength={32}
                value={tag.label}
                onInput={(e) => update(i, { label: typedTagLabel((e.currentTarget as HTMLInputElement).value) })}
                onBlur={(e) => {
                  const v = cleanTagLabel((e.currentTarget as HTMLInputElement).value);
                  if (v !== tag.label) update(i, { label: v });
                }}
              />
              <span class="tag-row__color">
                <select
                  class="field"
                  data-testid="set-tag-color"
                  aria-label={t("tags.colorN", "Tag {n} colour", { n })}
                  value={isPreset(tag.color) ? tag.color : "custom"}
                  onChange={(e) => {
                    const v = (e.currentTarget as HTMLSelectElement).value;
                    update(i, { color: v === "custom" ? tagCss(tag.color) : v });
                  }}
                >
                  {TAG_COLORS.map((c) => (
                    <option value={c}>{tagColorLabel(c)}</option>
                  ))}
                  <option value="custom">{t("tags.color.custom", "Custom…")}</option>
                </select>
                {!isPreset(tag.color) && (
                  <input
                    type="color"
                    data-testid="set-tag-custom"
                    aria-label={t("tags.customN", "Tag {n} custom colour", { n })}
                    value={tagCss(tag.color)}
                    onInput={(e) => update(i, { color: (e.currentTarget as HTMLInputElement).value })}
                  />
                )}
              </span>
              <select
                class="field"
                data-testid="set-tag-style"
                aria-label={t("tags.styleN", "Tag {n} look", { n })}
                value={tag.style}
                onChange={(e) => update(i, { style: (e.currentTarget as HTMLSelectElement).value as TagStyle })}
              >
                <option value="chip">{t("tags.style.chip", "Chip")}</option>
                <option value="text">{t("tags.style.text", "Coloured text")}</option>
              </select>
              <span>
                <IconButton
                  icon="chevron-up"
                  size="sm"
                  label={t("tags.moveUp", "Move up")}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                />
                <IconButton
                  icon="chevron-down"
                  size="sm"
                  label={t("tags.moveDown", "Move down")}
                  disabled={i === list.length - 1}
                  onClick={() => move(i, 1)}
                />
                <IconButton
                  icon="trash"
                  size="sm"
                  variant="danger"
                  data-testid="set-tag-remove"
                  label={t("tags.removeN", "Remove tag {n}", { n })}
                  onClick={() => saveTags(list.filter((_, j) => j !== i))}
                />
              </span>
            </li>
          );
        })}
      </ul>
      {list.length === 0 && <p class="set-hint set-hint--block">{t("tags.empty", "No tags. Add one, or reset to the template.")}</p>}
      <div class="tag-actions">
        <IconButton
          icon="plus"
          variant="plain"
          size="sm"
          data-testid="set-tag-add"
          label={t("tags.add", "Add tag")}
          text={t("tags.add", "Add tag")}
          disabled={list.length >= TAG_MAX}
          onClick={() => saveTags([...list, { label: "", color: nextColor(list), style: "chip" }])}
        />
        <IconButton
          icon="refresh"
          variant="plain"
          size="sm"
          data-testid="set-tag-reset"
          label={t("tags.reset", "Reset to template")}
          text={t("tags.reset", "Reset to template")}
          disabled={s.tags === null}
          onClick={() => resetTags()}
        />
      </div>
    </section>
  );
}
