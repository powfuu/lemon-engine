export function LogoMark({ size = 20 }: { size?: number }) {
  return <img src="/lemonstudio.webp" width={size} height={size} alt="" draggable={false} className="rounded-full object-cover" />;
}

/** Wordmark in the Lemon Studio lockup: the lime slice is the “o”. */
export function BrandName({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center font-bold tracking-[-0.05em] text-fg ${className}`}>
      Lem
      <img src="/lemonstudio.webp" alt="" aria-hidden draggable={false} className="mx-[0.03em] inline-block h-[0.78em] w-[0.78em] rounded-full object-cover" />
      n Studio
    </span>
  );
}

export function Wordmark() {
  return (
    <div className="flex items-center gap-2">
      <LogoMark />
      <BrandName className="text-[15px]" />
    </div>
  );
}
