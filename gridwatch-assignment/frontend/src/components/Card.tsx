export function Card({
  title,
  children,
  accent = 'cyan',
}: {
  title: string;
  children: React.ReactNode;
  accent?: 'cyan' | 'amber' | 'rose' | 'emerald';
}) {
  const accentBar: Record<string, string> = {
    cyan: 'from-cyan-500 to-blue-500',
    amber: 'from-amber-500 to-orange-500',
    rose: 'from-rose-500 to-pink-500',
    emerald: 'from-emerald-500 to-teal-500',
  };

  return (
    <section className="group relative overflow-hidden rounded-[28px] border border-slate-700/50 bg-gradient-to-b from-slate-900/80 to-slate-950/90 shadow-[0_16px_64px_rgba(0,0,0,0.4)] backdrop-blur-xl">
      <div
        className={`h-[2px] w-full bg-gradient-to-r ${accentBar[accent]} opacity-60`}
      />

    
      <div className="pointer-events-none absolute -right-20 -top-20 h-40 w-40 rounded-full bg-cyan-500/[0.04] blur-3xl" />

      <div className="p-6">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`h-3 w-3 rounded-full bg-gradient-to-br ${accentBar[accent]} shadow-[0_0_10px_rgba(6,182,212,0.3)]`}
            />
            <h2 className="text-[15px] font-semibold tracking-wide text-white/95">
              {title}
            </h2>
          </div>
          <div className="h-px flex-1 bg-gradient-to-r from-slate-700/60 to-transparent" />
        </div>
        {children}
      </div>
    </section>
  );
}