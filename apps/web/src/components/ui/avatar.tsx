import { cn } from "@/lib/utils";

function hue(name: string): number {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) sum = (sum + name.charCodeAt(i) * 7) % 360;
  return sum;
}

const sizes = {
  sm: "size-8 text-[11px]",
  md: "size-9 text-xs",
  lg: "size-11 text-sm",
} as const;

export function Avatar({
  name,
  size = "md",
  className,
}: {
  name: string;
  size?: keyof typeof sizes;
  className?: string;
}) {
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?";

  const h = hue(name);

  return (
    <div
      title={name}
      className={cn(
        "grid shrink-0 select-none place-items-center rounded-full font-semibold text-white ring-1 ring-black/5",
        sizes[size],
        className,
      )}
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${h} 62% 48%), hsl(${(h + 45) % 360} 58% 36%))`,
      }}
    >
      {initials}
    </div>
  );
}
