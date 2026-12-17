import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function BotSelect({
  label,
  value,
  options,
  onChange,
  compact = false,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  compact?: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 text-sm font-medium">
      {!compact && <span>{label}</span>}
      <Select
        items={options}
        value={value || null}
        disabled={options.length === 0}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger
          aria-label={label}
          size={compact ? "sm" : "default"}
          variant={compact ? "ghost" : "default"}
        >
          <SelectValue placeholder={label} />
        </SelectTrigger>
        <SelectPopup>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
