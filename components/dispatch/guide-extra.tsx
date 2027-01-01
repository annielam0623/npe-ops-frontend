import { gsmLength, nonGsmChars } from "@/lib/sms-gsm";
import { cn } from "@/lib/utils";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** staff 加的那一句能不能发：bad = 短信发不出的字；left = 还剩几个字（后端没带 extra_max = null）。 */
export function guideExtraState(extra: string, max: number | null | undefined) {
  const text = extra.trim();
  const bad = nonGsmChars(extra);
  const left = max != null ? max - gsmLength(text) : null;
  return {
    text,
    bad,
    left,
    blocked: bad.length > 0 || (left != null && left < 0),
  };
}

/**
 * 「Add a line after the link (optional)」：Send to guide 名单和 Hoover Dam 的确认框共用一格
 *（Annie 2026-10-30「最好可以在text里的链接后面可以让staff自己增加一点内容，但是限制在一条短信的长度」）。
 */
export function GuideExtraField({
  id,
  value,
  onChange,
  max,
  className,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  className?: string;
}) {
  const { bad, left, blocked } = guideExtraState(value, max);
  return (
    <div
      data-guide-extra
      className={cn("flex flex-col gap-1 text-[12.5px]", className)}
    >
      <label
        htmlFor={id}
        className="font-semibold text-[#1a1a1a] night:[[role=dialog]_&]:text-[#e6edf5]"
      >
        Add a line after the link (optional)
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. Meet at Door 3 by 6:15"
        className={cn(
          "h-8 max-w-[560px] rounded-[7px] border bg-white px-2 text-[13px] text-[#111]",
          blocked ? "border-[#dc2626]" : "border-black/25",
        )}
      />
      {bad.length ? (
        <span data-guide-extra-bad className="font-semibold text-[#A32D2D]">
          Use plain English letters. These can&rsquo;t go in a text:{" "}
          {bad.join(" ")}
        </span>
      ) : left != null && left < 0 ? (
        <span data-guide-extra-over className="font-semibold text-[#A32D2D]">
          Too long: {plural(-left, "character")} over. It must fit in one text
          message.
        </span>
      ) : (
        <span data-guide-extra-left className="text-[#6b7280]">
          {plural(left ?? 0, "character")} left
        </span>
      )}
    </div>
  );
}
