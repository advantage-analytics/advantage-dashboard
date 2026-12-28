import { cn } from "@/lib/utils";

/**
 * One of our own icons, drawn from its file as a mask so it takes the ink
 * beside it: an `<img>` keeps the grey it was saved in, and read lighter than
 * the Lucide icons on the same line. Size and ink (`bg-…`) come from the call
 * site.
 */
export function AssetIcon({
  src,
  className,
}: {
  src: string;
  className: string;
}) {
  const mask = `url("${src}") center / contain no-repeat`;
  return (
    <span
      aria-hidden="true"
      className={cn("shrink-0", className)}
      style={{ mask, WebkitMask: mask }}
    />
  );
}
