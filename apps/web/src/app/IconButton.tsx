// Shared icon button (docs/DESIGN.md "IconButton"). Icon-only buttons always get an accessible name
// (aria-label) and a tooltip (title); with `text` the visible text is the accessible name instead.
import type { ButtonHTMLAttributes, ComponentChildren } from "preact";
import { Icon, type IconName } from "./Icon";

type ButtonAttrs = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "icon" | "label" | "size" | "class" | "title" | "type">;

export interface IconButtonProps extends ButtonAttrs {
  icon: IconName;
  /** Accessible name (already translated with t()). Used as aria-label when there is no visible text. */
  label: string;
  /** Tooltip; defaults to `label` (add the shortcut here, e.g. "Zoom in (Ctrl +)"). */
  title?: string;
  /** Visible text next to the icon (then the text is the accessible name). */
  text?: ComponentChildren;
  /** ghost (default): transparent until hover; plain: bordered .btn; primary: accent fill. */
  variant?: "ghost" | "plain" | "primary" | "danger";
  size?: "sm" | "md";
  class?: string;
}

export function IconButton({ icon, label, title, text, variant = "ghost", size = "md", class: cls, ...rest }: IconButtonProps) {
  const classes = ["btn"];
  if (variant === "ghost") classes.push("btn--ghost");
  else if (variant === "primary") classes.push("btn--primary");
  else if (variant === "danger") classes.push("btn--ghost", "btn--danger");
  if (text === undefined) classes.push("btn--icon");
  if (size === "sm") classes.push("btn--sm");
  if (cls) classes.push(cls);
  return (
    <button
      type="button"
      class={classes.join(" ")}
      title={title ?? label}
      aria-label={text === undefined ? label : undefined}
      {...rest}
    >
      <Icon name={icon} size={size === "sm" ? "sm" : "md"} />
      {text !== undefined && <span class="btn-text">{text}</span>}
    </button>
  );
}
