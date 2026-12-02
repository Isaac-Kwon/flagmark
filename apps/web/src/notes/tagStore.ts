// Review tags in effect (reactive): the settings list, or the template of the UI language while the list was
// never edited (notes/tags.ts). Read by the Formatted editor, the formatted full view and the formatting toolbar.
import { computed } from "@preact/signals";
import { lang } from "../app/i18n";
import { settings, updateSettings } from "../settings/store";
import { effectiveTags, tagTemplate, type TagDef } from "./tags";

/** Tags drawn in the editor / full view (empty while highlighting is off). */
export const activeTags = computed<readonly TagDef[]>(() => {
  const s = settings.value;
  return effectiveTags(s.tags, s.tagsEnabled, lang.value);
});

/** The editable list: the stored one, or the language template (not stored until the first edit). */
export const tagList = computed<readonly TagDef[]>(() => settings.value.tags ?? tagTemplate(lang.value));

export function saveTags(tags: readonly TagDef[]): void {
  updateSettings({ tags: tags.map((t) => ({ ...t })) });
}

/** Back to the built-in template of the UI language (removes the stored list). */
export function resetTags(): void {
  updateSettings({ tags: null });
}
