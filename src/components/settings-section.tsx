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
