interface SegmentedProps<T extends string> {
  /** Names the group for screen readers */
  label: string
  options: { value: T; label: string }[]
  value: T
  disabled?: boolean
  onChange: (value: T) => void
}

/**
 * A choice between a few options, all in view.
 *
 * Real radio buttons do the work and keep the arrow keys, the pills are what
 * gets drawn.
 */
export default function Segmented<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`relative flex rounded-lg border border-line bg-raised p-0.5 ${
        disabled ? 'cursor-not-allowed opacity-60' : ''
      }`}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={`flex-1 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
        >
          <input
            type="radio"
            className="peer sr-only"
            name={label}
            value={option.value}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          <span
            className="block rounded-md px-3 py-1.5 text-center text-sm text-dim
              transition-colors duration-150 ease-rise
              peer-checked:bg-accent-soft peer-checked:text-accent-ink
              peer-focus-visible:outline-solid peer-focus-visible:outline-2
              peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
          >
            {option.label}
          </span>
        </label>
      ))}
    </div>
  )
}
