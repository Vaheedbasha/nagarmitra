import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

interface LogoProps {
  to?: string;
  variant?: "light" | "dark";
  size?: "sm" | "md" | "lg";
  compact?: boolean;
}

export function LogoMark({ size = "md", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <div
      className={cn(
        "relative inline-flex flex-shrink-0 select-none overflow-hidden rounded-xl shadow-sm transition-transform duration-200 group-hover:scale-105",
        size === "sm" ? "h-8 w-8" : size === "lg" ? "h-11 w-11" : "h-8 w-8 sm:h-[38px] sm:w-[38px]",
        className
      )}
    >
      <img
        src="/icon-192.png"
        alt="NagarMitra Logo"
        className="h-full w-full object-cover"
        loading="eager"
      />
    </div>
  );
}

export function Logo({ to = "/", variant = "dark", size = "md", compact }: LogoProps) {
  return (
    <Link to={to} className="focus-ring inline-flex rounded-xl" aria-label="NagarMitra home">
      <span className="group flex items-center">
        {compact ? (
          <LogoMark size={size} />
        ) : (
          <img
            src={variant === "dark" ? "/nagarmitra-logo.png" : "/nagarmitra-logo-light.png"}
            alt="NagarMitra — Civic Intelligence"
            className={cn(
              "w-auto transition-opacity duration-200 group-hover:opacity-90",
              size === "sm" ? "h-7" : size === "lg" ? "h-11" : "h-8 sm:h-9"
            )}
            loading="eager"
          />
        )}
      </span>
    </Link>
  );
}
