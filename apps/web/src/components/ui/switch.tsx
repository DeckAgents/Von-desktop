import { Switch as SwitchPrimitive } from "@base-ui/react/switch";

import { cn } from "~/lib/utils";

function Switch({
  className,
  size = "default",
  tone = "default",
  mixed = false,
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "default" | "sm";
  tone?: "default" | "neutral";
  mixed?: boolean;
}) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "group/switch inline-flex shrink-0 cursor-pointer items-center rounded-full p-0.5 outline-none transition-[background-color,box-shadow] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-unchecked:bg-foreground/15 hover:data-unchecked:bg-foreground/22 data-disabled:cursor-not-allowed data-disabled:opacity-55 data-[mixed]:bg-foreground/15",
        tone === "neutral"
          ? "cursor-default data-checked:bg-foreground/85 hover:data-checked:bg-foreground"
          : "data-checked:bg-primary",
        size === "sm" ? "h-4 w-7" : "h-5 w-9",
        className,
      )}
      data-size={size}
      data-slot="switch"
      data-mixed={mixed ? "" : undefined}
      // Base UI overwrites aria-checked even with undefined; pass it only for mixed state.
      {...(mixed ? { "aria-checked": "mixed" as const } : {})}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "pointer-events-none block shrink-0 rounded-full bg-background shadow-[0_1px_2px_rgba(0,0,0,0.22)] ring-1 ring-black/5 transition-[translate,scale,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-checked:ring-0 dark:data-unchecked:bg-foreground/85 group-active/switch:not-data-disabled:scale-92",
          tone === "neutral" ? "data-checked:bg-popover" : "data-checked:bg-primary-foreground",
          size === "sm" ? "size-3 data-checked:translate-x-3" : "size-4 data-checked:translate-x-4",
          mixed &&
            (size === "sm"
              ? "translate-x-1.5 opacity-80 data-checked:translate-x-1.5"
              : "translate-x-2 opacity-80 data-checked:translate-x-2"),
        )}
        data-slot="switch-thumb"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
