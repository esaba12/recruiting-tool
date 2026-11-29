// With an icon, the icon stands in for a leading emoji ('🟢 Warm' shows as <Flame/> Warm).
export default function Badge({ label, color = 'bg-ink-100 text-ink-600', icon: Icon }) {
  const text = Icon && typeof label === 'string' ? label.replace(/^[^\p{L}\p{N}]+/u, '') : label
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-xs font-semibold whitespace-nowrap ${color}`}>
      {Icon && <Icon size={12} strokeWidth={2.5} />}
      {text}
    </span>
  )
}
