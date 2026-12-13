import { cn } from '@/lib/utils';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7', className)} aria-hidden>
      <rect width="32" height="32" rx="7" fill="currentColor" className="text-primary" />
      <path d="M9 22V10h10" stroke="var(--brand-teal)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M9 16h7" stroke="white" strokeWidth="3" strokeLinecap="round" />
      <circle cx="22.5" cy="21.5" r="2.5" fill="var(--brand-teal)" />
    </svg>
  );
}

export function Logo({ className, inverted }: { className?: string; inverted?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark className={inverted ? '[&_rect]:fill-white/10' : undefined} />
      <span className={cn('font-display text-[17px] font-extrabold tracking-tight', inverted ? 'text-white' : 'text-primary')}>
        E‑TPO
      </span>
    </span>
  );
}
