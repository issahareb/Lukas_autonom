import * as React from "react"

import { cn } from "@/lib/utils"

/*
 * WHY THAT FILE WAS ENDED. The "terminal look" sat not only in the sides, but down here: each box
 * was an angular box with 1px frame on a transparent background. As long as this building block
 * looks like this, each page will remain half-old, no matter how you swipe it over it. Now, not a
 * frame, but a slightly brightened area that will get a little brighter when you type it, the same
 * language as the tiles and the input line on the front page. The focus ring remains — it’s not an
 * ornament, but what you can tell where you are with the keyboard.
 */

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-10 w-full rounded-xl bg-muted/60 px-4 py-1 text-base transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground/60 hover:bg-[var(--hd-hover)] focus-visible:bg-muted/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className
        )}
        ref={ref}
        {...props}
      />
    )
  }
)
Input.displayName = "Input"

export { Input }
