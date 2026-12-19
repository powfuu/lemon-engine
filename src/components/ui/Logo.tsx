/** Lemon Engine mark: a lemon slice whose segments form an aperture (same shape as the app icon). */
export function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="11" style={{ fill: "var(--color-accent)" }} />
      <circle cx="12" cy="12" r="9.2" fill="#1a1405" />
      <path d="M12.74 10.58L15.51 5.26A7.6 7.6 0 0 1 18.74 8.49L13.42 11.26Z M13.53 11.52L19.25 9.71A7.6 7.6 0 0 1 19.25 14.29L13.53 12.48Z M13.42 12.74L18.74 15.51A7.6 7.6 0 0 1 15.51 18.74L12.74 13.42Z M12.48 13.53L14.29 19.25A7.6 7.6 0 0 1 9.71 19.25L11.52 13.53Z M11.26 13.42L8.49 18.74A7.6 7.6 0 0 1 5.26 15.51L10.58 12.74Z M10.47 12.48L4.75 14.29A7.6 7.6 0 0 1 4.75 9.71L10.47 11.52Z M10.58 11.26L5.26 8.49A7.6 7.6 0 0 1 8.49 5.26L11.26 10.58Z M11.52 10.47L9.71 4.75A7.6 7.6 0 0 1 14.29 4.75L12.48 10.47Z" style={{ fill: "var(--color-accent)" }} />
      <circle cx="12" cy="12" r="1.1" fill="#fff6b8" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <div className="flex items-center gap-2">
      <LogoMark />
      <span className="text-[13.5px] font-semibold uppercase tracking-[0.32em] text-fg">lemon engine</span>
    </div>
  );
}
