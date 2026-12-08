export const inputClass =
  "rounded-lg border border-border bg-bg/40 px-3 py-2 text-sm text-text transition-colors outline-none placeholder:text-muted/70 focus:border-accent/70";

export const secondaryButtonClass =
  "shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs text-text transition-colors hover:bg-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default disabled:text-muted disabled:hover:bg-transparent";

type SettingsSectionProps = {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
};

export function SettingsSection({ title, aside, children }: SettingsSectionProps) {
  return (
    <section className="mt-7 first:mt-0">
      <div className="mb-1 flex items-baseline justify-between">
        <h3 className="text-xs text-muted">{title}</h3>
        {aside}
      </div>
      <div className="divide-y divide-border/70">{children}</div>
    </section>
  );
}

type SwitchRowProps = {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

export function SwitchRow({ label, description, checked, onChange }: SwitchRowProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-6 py-3.5">
      <span className="min-w-0">
        <span className="block text-sm text-text">{label}</span>
        <span className="mt-0.5 block text-xs text-muted">{description}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
          checked ? "border-accent bg-accent" : "border-border bg-elevated"
        }`}
      >
        <span
          className={`absolute top-1/2 left-0.5 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-text transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </label>
  );
}
