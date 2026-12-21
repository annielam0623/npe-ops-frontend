import { cn } from "@/lib/utils";

/**
 * 未处理数量的红色数字气泡（同 Dashboard Messages 标题旁的 CountPill，#dc3545）。
 * Annie 2026-12-20（leave-prominent L3）：「有未处理的都都挂气泡，总共有几个未处理数字就放几」。
 * 0 / 负数不出。size="lg" 用在大块标题旁（22px），默认 18px 用在标签 / 切换键 / 小标题旁。
 */
export function CountBubble({
  count,
  size = "sm",
  label,
  className,
  ...rest
}: {
  count: number;
  size?: "sm" | "lg";
  /** 读屏 / 悬停时的说明，例如「3 waiting」；不给就只读数字。 */
  label?: string;
  className?: string;
} & Record<`data-${string}`, string | boolean | undefined>) {
  if (!(count > 0)) return null;
  return (
    <span
      {...rest}
      data-count-bubble={count}
      title={label}
      aria-label={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-[#dc3545] leading-none font-bold whitespace-nowrap text-white tabular-nums",
        size === "lg"
          ? "h-[22px] min-w-[22px] px-[7px] text-[12px]"
          : "h-[18px] min-w-[18px] px-1.5 text-[10px]",
        className,
      )}
    >
      {count}
    </span>
  );
}
