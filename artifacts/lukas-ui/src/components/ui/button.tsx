import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0" +
" hover-elevate active-elevate-2",
  {
    variants: {
      variant: {
        /*
         * A 1px stroke around each button was the second big part of the terminal impression: eight
         * bordered boxes next to each other read like a toolbar from the nineties. A distinction is
         * now made about the FLAECHE — filled means "this is the main thing here", brightened means
         * "also possible".
         */
        default: "bg-primary text-primary-foreground",
        destructive: "bg-destructive/15 text-[color:var(--bad)] hover:bg-destructive/25",
        outline: "bg-muted/60 hover:bg-muted/60",
        secondary: "bg-secondary text-secondary-foreground",
        ghost: "hover:bg-muted/60",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        // @replit changed sizes
        default: "min-h-10 px-5 py-2",
        sm: "min-h-9 px-4 text-xs",
        lg: "min-h-11 px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
