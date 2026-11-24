// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The Jnana mark: ज्ञ (jña, from jñāna) on a soft accent tile. Colour follows --accent via
// currentColor. Fill only, no hairline, so it never reads as one of the outlined header buttons.
// Glyph path: Noto Sans Devanagari Bold (OFL), outlined, ink-fitted to 60% of the tile height.
// Keep in sync with public/jnana.svg and src-tauri/icons/app-icon.svg (see DESIGN.md).
export function JnanaMark({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" style={{ color: 'var(--accent)' }}>
      <rect width="24" height="24" rx="6" fill="currentColor" fillOpacity=".18" />
      <path fill="currentColor" d="M17.41,7.22L17.41,17.37L14.63,17.37L14.63,7.22L4.76,7.22L4.76,5L19.24,5L19.24,7.22L17.41,7.22ZM10.05,12.92Q10.05,12.38 9.7,11.96Q9.36,11.54 8.6,11.2Q7.83,10.86 6.58,10.6L7.26,8.78L15.59,8.78L15.26,10.95L13.22,10.95Q12.46,10.95 11.81,10.9Q11.17,10.85 10.53,10.7L10.14,10.3Q11.4,10.69 12.11,11.48Q12.81,12.27 12.81,13.39Q12.81,14.64 11.86,15.42Q10.91,16.2 9.16,16.31Q9.09,16.31 8.94,16.4Q8.8,16.48 8.51,16.48Q7.1,16.48 6.21,15.92Q5.32,15.36 5.32,14.44Q5.32,13.84 5.7,13.48Q6.09,13.11 6.74,13.11Q7.66,13.11 8.23,13.72Q8.81,14.33 9.34,15.37Q9.9,16.03 10.57,16.68Q11.24,17.34 12.03,18.02L10.09,19.4Q9.3,18.52 8.67,17.66Q8.03,16.81 7.51,15.98L6.45,14.29Q6.93,14.44 7.36,14.42Q7.8,14.4 8.21,14.29Q9.14,14.28 9.59,13.92Q10.05,13.55 10.05,12.92Z" />
    </svg>
  )
}
