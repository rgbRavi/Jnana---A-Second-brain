// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One form field a plugin described as data, built with the app's own controls. Used by the
// plugin's settings pane and by its section of the agent editor.

import { useId } from 'react'
import { SettingSelect, SettingSlider, SettingToggle } from './SettingControls'
import { SettingField, settingInputClass, hintId } from './SettingLayout'
import type { PluginSettingField } from '../../lib/pluginApi'

/** A stored value that's no longer an option (the plugin changed its list) would render
 *  blank — keep it visible as an extra entry instead. */
function selectOptions<T extends { value: string; label: string }>(options: T[], value: string): { value: string; label: string }[] {
  if (value === '' || options.some((o) => o.value === value)) return options
  return [{ value, label: value }, ...options]
}

export function FieldRow({
  field,
  value,
  onChange,
  maxLength,
}: {
  field: PluginSettingField
  value: unknown
  onChange: (v: unknown) => void
  /** For `text` fields. */
  maxLength?: number
}) {
  const id = useId()
  if (field.type === 'toggle') {
    return <SettingToggle checked={Boolean(value)} onChange={onChange} label={field.label} hint={field.hint} />
  }
  const described = field.hint ? hintId(id) : undefined
  return (
    <SettingField label={field.label} htmlFor={id} hint={field.hint}>
      {field.type === 'select' && (
        <SettingSelect
          id={id}
          value={String(value ?? '')}
          onChange={onChange}
          options={selectOptions(field.options ?? [], String(value ?? ''))}
          ariaDescribedBy={described}
        />
      )}
      {field.type === 'number' && (
        <SettingSlider
          id={id}
          value={Number(value ?? field.min ?? 0)}
          min={field.min ?? 0}
          max={field.max ?? 100}
          step={field.step ?? 1}
          ariaLabel={field.label}
          onChange={onChange}
        />
      )}
      {field.type === 'text' && (
        <input
          id={id}
          className={settingInputClass}
          aria-describedby={described}
          maxLength={maxLength}
          value={String(value ?? '')}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </SettingField>
  )
}
