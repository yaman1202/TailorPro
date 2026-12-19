import { useState } from 'react'
import { CUSTOM_GARMENT_VALUE, cleanGarmentName, garmentInUse, garmentKey, ladiesGarments, measurementTemplates } from '../data/measurementTemplates.js'
import useAppData from '../services/useAppData.jsx'
import { Button, Card, Select } from './UI.jsx'

function AddType({ query, choose }) {
  const { changeGarment, garmentTypes = [] } = useAppData()
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const name = cleanGarmentName(draft)
  const existing = [...ladiesGarments, ...garmentTypes.filter(type => !type.archived).map(type => type.name)]
    .find(item => garmentKey(item) === garmentKey(name))
  async function save() {
    if (saving || !name) return
    if (existing) return choose(existing)
    setSaving(true)
    setError('')
    try {
      const saved = await changeGarment('add', { name })
      choose(saved.name)
    } catch (failure) {
      setError(failure.message || 'Could not save clothing type. Try again.')
      setSaving(false)
    }
  }
  return <div className="select-action">
    {draft === null
      ? <Button type="button" variant="secondary" onClick={() => setDraft(query)}>+ Add New Clothing Type</Button>
      : <>
        <input autoFocus maxLength={80} aria-label="New clothing type" placeholder="e.g. Kurta"
          value={draft} disabled={saving} onChange={event => { setDraft(event.target.value); setError('') }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              save()
            }
          }} />
        {error && <small role="alert">{error}</small>}
        {existing && <small role="status">Already in your library</small>}
        <Button type="button" disabled={!name || saving} onClick={save}>
          {saving ? 'Saving…' : existing ? 'Select ' + existing : 'Save and select'}
        </Button>
      </>}
  </div>
}

export default function GarmentSelect({ value, onSelect, children }) {
  const { garmentTypes = [] } = useAppData()
  const active = garmentTypes.filter(item => !item.archived)
  const historical = value !== CUSTOM_GARMENT_VALUE && !ladiesGarments.includes(value) && !active.some(type => type.name === value)
  return <Select value={value} onChange={event => onSelect(event.target.value)}
    renderAction={props => <AddType {...props} />}>
    {historical && <option value={value}>{value}</option>}
    {active.length > 0 && <optgroup label="My clothing types">
      {active.map(type => <option key={type.id}>{type.name}</option>)}
    </optgroup>}
    {measurementTemplates.map(({ group, garments }) => <optgroup key={group} label={group}>
      {garments.map(({ name }) => <option key={name}>{name}</option>)}
    </optgroup>)}
    {children}
  </Select>
}

function LibraryRow({ item }) {
  const data = useAppData()
  const used = garmentInUse(item.name, data)
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function update(action) {
    if (action === 'delete' && !window.confirm('Delete unused clothing type “' + item.name + '”?')) return
    setBusy(true)
    setError('')
    try {
      await data.changeGarment(action, { id: item.id, name: draft ?? item.name })
      setDraft(null)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  const action = (label, handler) => <Button type="button" variant="secondary" disabled={busy} onClick={handler}>{label}</Button>
  return <div className="garment-row">
    {draft === null ? <>
      <span>{item.name}{item.archived ? ' (archived)' : ''}</span>
      {!used && action('Edit', () => setDraft(item.name))}
      {!used && action('Delete', () => update('delete'))}
      {item.archived ? action('Restore', () => update('restore')) : action('Archive', () => update('archive'))}
    </> : <>
      <input autoFocus aria-label="Clothing name" maxLength={80} value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); if (!busy) update('rename') }
        }} />
      {action('Save', () => update('rename'))}
      {action('Cancel', () => { setDraft(null); setError('') })}
    </>}
    {error && <small role="alert">{error}</small>}
  </div>
}

export function GarmentLibrary() {
  const { garmentTypes = [] } = useAppData()
  return <Card className="settings-card garment-library">
    <div className="settings-card-heading"><div>
      <h2>My clothing types</h2>
      <p>Add a type in an order or measurement form. Archive used names to keep their history.</p>
    </div></div>
    {garmentTypes.map(item => <LibraryRow key={item.id} item={item} />)}
  </Card>
}
