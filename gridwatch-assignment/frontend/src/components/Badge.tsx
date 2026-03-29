export function Badge({ value }: { value: string | boolean }) {
  const normalized = String(value).toLowerCase();

  const config: Record<string, { border: string; bg: string; text: string; dot: string; glow: string }> = {
    critical: {
      border: 'border-rose-500/40',
      bg: 'bg-rose-500/[0.12]',
      text: 'text-rose-300',
      dot: 'bg-rose-400',
      glow: 'shadow-[0_0_8px_rgba(244,63,94,0.3)]',
    },
    warning: {
      border: 'border-amber-500/40',
      bg: 'bg-amber-500/[0.12]',
      text: 'text-amber-300',
      dot: 'bg-amber-400',
      glow: 'shadow-[0_0_8px_rgba(245,158,11,0.3)]',
    },
    silent: {
      border: 'border-violet-500/40',
      bg: 'bg-violet-500/[0.12]',
      text: 'text-violet-300',
      dot: 'bg-violet-400',
      glow: 'shadow-[0_0_8px_rgba(139,92,246,0.25)]',
    },
    acknowledged: {
      border: 'border-sky-500/40',
      bg: 'bg-sky-500/[0.12]',
      text: 'text-sky-300',
      dot: 'bg-sky-400',
      glow: 'shadow-[0_0_8px_rgba(14,165,233,0.25)]',
    },
    resolved: {
      border: 'border-emerald-500/40',
      bg: 'bg-emerald-500/[0.12]',
      text: 'text-emerald-300',
      dot: 'bg-emerald-400',
      glow: 'shadow-[0_0_8px_rgba(16,185,129,0.25)]',
    },
    suppressed: {
      border: 'border-cyan-500/40',
      bg: 'bg-cyan-500/[0.12]',
      text: 'text-cyan-300',
      dot: 'bg-cyan-400',
      glow: 'shadow-[0_0_8px_rgba(6,182,212,0.25)]',
    },
    open: {
      border: 'border-orange-500/40',
      bg: 'bg-orange-500/[0.12]',
      text: 'text-orange-300',
      dot: 'bg-orange-400',
      glow: 'shadow-[0_0_8px_rgba(249,115,22,0.25)]',
    },
    healthy: {
      border: 'border-emerald-500/40',
      bg: 'bg-emerald-500/[0.12]',
      text: 'text-emerald-300',
      dot: 'bg-emerald-400',
      glow: 'shadow-[0_0_8px_rgba(16,185,129,0.25)]',
    },
  };

  const fallback = config.healthy;
  const c =
    config[normalized] ||
    (normalized === 'true' ? config.suppressed : fallback);

  const isLive = ['critical', 'warning', 'open'].includes(normalized);

  return (
    <span
      className={`
        relative inline-flex items-center gap-2 rounded-full border
        px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.2em]
        backdrop-blur-sm
        ${c.border} ${c.bg} ${c.text} ${c.glow}
      `}
    >
      <span className="relative flex h-2 w-2">
        {isLive && (
          <span
            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${c.dot}`}
          />
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${c.dot}`} />
      </span>
      {normalized}
    </span>
  );
}