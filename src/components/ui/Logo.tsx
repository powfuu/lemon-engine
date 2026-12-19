export function LogoMark({ size = 20 }: { size?: number }) {
  return <img src="/lemon.svg" width={size} height={size} alt="" draggable={false} />;
}

export function Wordmark() {
  return (
    <div className="flex items-center gap-2">
      <LogoMark />
      <span className="text-[13.5px] font-semibold uppercase tracking-[0.32em] text-fg">lemon engine</span>
    </div>
  );
}
