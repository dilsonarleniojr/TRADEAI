"use client";

import React from "react";
import { cn } from "@/lib/utils";

// ==========================================
// CARD: default, focal (dark), secondary, dashed
// ==========================================
export interface AppCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: "default" | "focal" | "secondary" | "dashed";
  padding?: "none" | "sm" | "md" | "lg";
}

export function AppCard({
  variant = "default",
  padding = "md",
  className,
  children,
  ...props
}: AppCardProps) {
  const variantStyles = {
    default: "bg-card text-card-foreground border border-border rounded-[12px] shadow-[0_1px_2px_rgba(15,23,42,0.03)]",
    focal: "bg-[#0F1622] text-white border border-white/10 rounded-[16px] shadow-[0_2px_8px_rgba(15,23,42,0.08)]",
    secondary: "bg-muted/70 text-foreground border border-border rounded-[12px]",
    dashed: "bg-transparent border border-dashed border-input text-muted-foreground rounded-[12px]",
  };

  const paddingStyles = {
    none: "p-0",
    sm: "p-4",
    md: "p-4 sm:p-6",
    lg: "p-6 sm:p-8",
  };

  return (
    <div
      className={cn(
        "transition-all duration-150",
        variantStyles[variant],
        paddingStyles[padding],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

// ==========================================
// METRIC: rótulo + número serifado + legenda
// ==========================================
export interface MetricDisplayProps {
  label: string;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  size?: "hero" | "kpi" | "card" | "compact";
  isGain?: boolean | null; // true: gain, false: loss, null: neutral
  onFocalDark?: boolean;
  prefix?: string;
  className?: string;
}

export function MetricDisplay({
  label,
  value,
  subtitle,
  size = "card",
  isGain = null,
  onFocalDark = false,
  prefix,
  className,
}: MetricDisplayProps) {
  const sizeStyles = {
    hero: "text-[50px] md:text-[76px] leading-[1.02]",
    kpi: "text-[32px] md:text-[40px] leading-[1.08]",
    card: "text-[26px] md:text-[34px] leading-[1.12]",
    compact: "text-[20px] md:text-[24px] leading-[1.15]",
  };

  const colorStyles = onFocalDark
    ? isGain === true
      ? "text-[#22C55E]"
      : isGain === false
        ? "text-[#EF4444]"
        : "text-[#FFFFFF]"
    : isGain === true
      ? "text-[#22C55E] dark:text-[#22C55E]"
      : isGain === false
        ? "text-[#EF4444] dark:text-[#EF4444]"
        : "text-foreground dark:text-foreground";

  return (
    <div className={cn("flex flex-col space-y-1", className)}>
      <span
        className={cn(
          "text-[13px] md:text-[14px] font-sans font-medium",
          onFocalDark ? "text-muted-foreground" : "text-muted-foreground dark:text-muted-foreground"
        )}
      >
        {label}
      </span>
      <div className="flex items-baseline space-x-1">
        {prefix && (
          <span
            className={cn(
              "font-sans font-semibold tracking-tight text-[24px] select-none",
              onFocalDark ? "text-muted-foreground" : "text-muted-foreground"
            )}
          >
            {prefix}
          </span>
        )}
        <span
          className={cn(
            "font-sans font-semibold tracking-tight tabular-nums tracking-[-0.02em]",
            sizeStyles[size],
            colorStyles
          )}
        >
          {value}
        </span>
      </div>
      {subtitle && (
        <div
          className={cn(
            "text-[12px] md:text-[13px] font-sans flex items-center space-x-1.5",
            onFocalDark ? "text-muted-foreground" : "text-muted-foreground dark:text-muted-foreground"
          )}
        >
          {subtitle}
        </div>
      )}
    </div>
  );
}

// ==========================================
// METRIC STRIP: linha de métricas horizontais
// ==========================================
export function MetricStrip({
  children,
  onFocalDark = false,
  className,
}: {
  children: React.ReactNode;
  onFocalDark?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-flow-col auto-cols-fr gap-4 sm:gap-6 divide-x",
        onFocalDark
          ? "divide-border"
          : "divide-border dark:divide-white/10",
        className
      )}
    >
      {React.Children.map(children, (child, idx) => (
        <div key={idx} className={idx > 0 ? "pl-4 sm:pl-6" : ""}>
          {child}
        </div>
      ))}
    </div>
  );
}

// ==========================================
// SEGMENTED CONTROL: trilho cinza e pílula ativa
// ==========================================
export interface SegmentedItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
}

export function SegmentedControl<T extends string = string>({
  items,
  value,
  onChange,
  className,
  size = "md",
}: {
  items: SegmentedItem<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex items-center p-1 bg-muted rounded-[8px] border border-border",
        className
      )}
    >
      {items.map((item) => {
        const isActive = item.id === value;
        return (
          <button
            key={item.id}
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={cn(
              "flex items-center space-x-1.5 rounded-[6px] font-sans font-medium transition-all duration-150 select-none min-h-[32px] cursor-pointer",
              size === "sm" ? "px-3 py-1 text-xs" : "px-3.5 py-1.5 text-sm",
              isActive
                ? "bg-card text-foreground shadow-xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {item.icon && <span className="w-4 h-4">{item.icon}</span>}
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span
                className={cn(
                  "text-[11px] px-1.5 py-0.2 rounded-full tabular-nums font-semibold",
                  isActive
                    ? "bg-secondary dark:bg-white/10 text-foreground dark:text-white"
                    : "bg-secondary dark:bg-white/5 text-muted-foreground"
                )}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ==========================================
// PILL / CHIP: tags de status e categorias
// ==========================================
export function AppChip({
  children,
  variant = "default",
  className,
}: {
  children: React.ReactNode;
  variant?: "default" | "success" | "danger" | "warn" | "focal-gain" | "focal-loss" | "blue";
  className?: string;
}) {
  const variants = {
    default: "bg-muted text-foreground border border-border",
    success: "bg-emerald-500/10 text-[#059669] dark:text-[#10B981] border border-emerald-500/20",
    danger: "bg-red-500/10 text-[#DC2626] dark:text-[#EF4444] border border-red-500/20",
    warn: "bg-amber-500/10 text-[#D97706] dark:text-[#F59E0B] border border-amber-500/20",
    "focal-gain": "bg-emerald-500/15 text-[#10B981] border border-emerald-500/30",
    "focal-loss": "bg-red-500/15 text-[#EF4444] border border-red-500/30",
    blue: "bg-blue-500/10 text-[#2563EB] dark:text-[#60A5FA] border border-blue-500/20",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-medium tabular-nums select-none",
        variants[variant],
        className
      )}
    >
      {children}
    </span>
  );
}

// ==========================================
// SWITCH BOTÃO COM ARIA-PRESSED
// ==========================================
export function AppSwitch({
  checked,
  onCheckedChange,
  label,
  disabled = false,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("inline-flex items-center space-x-2.5 select-none", className)}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] focus-visible:ring-offset-2",
          checked
            ? "bg-[#22C55E]"
            : "bg-border dark:bg-[#334155]",
          disabled && "opacity-50 cursor-not-allowed"
        )}
      >
        <span
          className={cn(
            "pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out",
            checked ? "translate-x-5" : "translate-x-0"
          )}
        />
      </button>
      {label && (
        <span className="text-[14px] font-sans font-medium text-foreground dark:text-foreground">
          {label}
        </span>
      )}
    </div>
  );
}

// ==========================================
// NOTICE / BANNER
// ==========================================
export function NoticeBanner({
  title,
  description,
  variant = "warn",
  action,
  className,
}: {
  title: string;
  description?: string;
  variant?: "warn" | "info" | "error";
  action?: React.ReactNode;
  className?: string;
}) {
  const styles = {
    warn: "bg-[#FFF4DC] border-[#FFE7A8] text-[#6B4300]",
    info: "bg-[#E7EEFC] border-[#C5D7FA] text-[#3B82F6]",
    error: "bg-[#FDF4F3] border-[#F1C9C5] text-[#EF4444]",
  };

  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-[16px] border gap-3 font-sans",
        styles[variant],
        className
      )}
    >
      <div className="space-y-0.5">
        <h4 className="font-semibold text-[14px]">{title}</h4>
        {description && <p className="text-[13px] opacity-90">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// ==========================================
// EMPTY STATE
// ==========================================
export function EmptyStateView({
  title,
  description,
  icon,
  action,
  className,
}: {
  title: string;
  description: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center p-8 text-center rounded-[12px] border border-dashed border-border space-y-3 font-sans",
        className
      )}
    >
      {icon && <div className="p-3 bg-muted rounded-[8px] text-muted-foreground">{icon}</div>}
      <h3 className="text-[18px] font-semibold text-foreground">{title}</h3>
      <p className="text-[14px] text-muted-foreground max-w-md">{description}</p>
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

// ==========================================
// BUTTON: primary | secondary | ghost | danger | success
// ==========================================
export interface AppButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "success";
  size?: "sm" | "md";
}

export function AppButton({
  variant = "primary",
  size = "md",
  className,
  children,
  ...props
}: AppButtonProps) {
  const variantClasses = {
    primary: "bg-[#3B82F6] text-[#FAFAFA] hover:bg-[#2563EB] active:bg-[#1D4ED8]",
    secondary: "bg-secondary text-secondary-foreground border border-border hover:bg-muted",
    ghost: "bg-transparent text-muted-foreground hover:text-foreground hover:bg-muted",
    danger: "bg-[#EF4444] text-[#FAFAFA] hover:bg-[#DC2626] active:bg-[#B91C1C]",
    success: "bg-[#22C55E] text-[#09090B] font-semibold hover:bg-[#16A34A]",
  };

  const sizeClasses = {
    sm: "h-8 px-3 text-xs",
    md: "h-10 px-4 text-sm",
  };

  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-[8px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] disabled:opacity-50 disabled:pointer-events-none cursor-pointer select-none",
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

// ==========================================
// INPUT: altura única 40px, radius 8px
// ==========================================
export type AppInputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const AppInput = React.forwardRef<HTMLInputElement, AppInputProps>(
  ({ className, ...props }, ref) => {
    return (
      <input
        ref={ref}
        className={cn(
          "w-full h-10 px-3 rounded-[8px] bg-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[#3B82F6] disabled:opacity-50",
          className
        )}
        {...props}
      />
    );
  }
);
AppInput.displayName = "AppInput";

// ==========================================
// BADGE: positive | neutral | warning | negative
// ==========================================
export function AppBadge({
  variant = "neutral",
  className,
  children,
}: {
  variant?: "positive" | "neutral" | "warning" | "negative";
  className?: string;
  children: React.ReactNode;
}) {
  const variants = {
    positive: "bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/25",
    neutral: "bg-secondary text-muted-foreground border border-border",
    warning: "bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/25",
    negative: "bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/25",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 rounded-[6px] text-xs font-medium tabular-nums select-none",
        variants[variant],
        className
      )}
    >
      {children}
    </span>
  );
}

// ==========================================
// MODAL BASE: largura 640px, padding 24px, radius 16px
// ==========================================
export function AppModal({
  open,
  onClose,
  title,
  description,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className={cn(
          "w-full max-w-[640px] p-6 rounded-[16px] bg-card border border-border shadow-sm space-y-4",
          className
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1">
          <h2 className="text-[18px] font-semibold text-foreground">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

// ==========================================
// TABLE PRIMITIVES: row height 44px, header 12px/600, tabular-nums
// ==========================================
export function AppTable({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full text-left border-collapse tabular-nums", className)}>
        {children}
      </table>
    </div>
  );
}

export function AppTableHeaderRow({ children }: { children: React.ReactNode }) {
  return (
    <tr className="h-[44px] border-b border-border bg-secondary/40 text-xs font-semibold text-muted-foreground">
      {children}
    </tr>
  );
}

export function AppTableRow({
  children,
  onClick,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <tr
      onClick={onClick}
      className={cn(
        "h-[44px] border-b border-border last:border-b-0 text-sm transition-colors duration-150 hover:bg-secondary/50",
        onClick && "cursor-pointer",
        className
      )}
    >
      {children}
    </tr>
  );
}

// ==========================================
// STATUS INDICATOR: online | offline | error | syncing | waiting
// ==========================================
export type SystemStatusType = "online" | "offline" | "error" | "syncing" | "waiting";

const STATUS_META: Record<
  SystemStatusType,
  { label: string; dot: string; badge: string }
> = {
  online: {
    label: "Online",
    dot: "bg-[#22C55E]",
    badge: "bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/25",
  },
  offline: {
    label: "Offline",
    dot: "bg-[#A1A1AA]",
    badge: "bg-secondary text-muted-foreground border-border",
  },
  error: {
    label: "Erro",
    dot: "bg-[#EF4444]",
    badge: "bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/25",
  },
  syncing: {
    label: "Sincronizando",
    dot: "bg-[#3B82F6]",
    badge: "bg-[#3B82F6]/15 text-[#3B82F6] border-[#3B82F6]/25",
  },
  waiting: {
    label: "Aguardando",
    dot: "bg-[#F59E0B]",
    badge: "bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/25",
  },
};

export function StatusIndicator({
  status,
  label,
  className,
}: {
  status: SystemStatusType;
  label?: string;
  className?: string;
}) {
  const meta = STATUS_META[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] border text-xs font-medium select-none transition-colors duration-150",
        meta.badge,
        className
      )}
    >
      <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", meta.dot)} />
      <span>{label ?? meta.label}</span>
    </span>
  );
}

