import { type FormEvent, useState } from 'react'
import { saveDetails } from '../data/participantDetails'
import { t } from '../lib/i18n'
import { DETAIL_LABEL, DETAIL_MAX, GENDER_LABEL, type Gender, type ParticipantDetails, hasDetails, maskId, tidyDetails } from '../lib/participantDetails'
import type { WeeklyClass } from '../lib/types'
import { Button, ErrorNote, friendlyError, inputClass } from './ui'

/** Training: a participant's private details on the list. The ID number stays masked until asked. */
export function DetailsLine({ details }: { details: ParticipantDetails | undefined }) {
  const [shown, setShown] = useState(false)
  if (!hasDetails(details)) return null
  const d = details!
  return (
    <span className="mt-0.5 block text-xs text-muted">
      {d.idNumber && (
        <>
          <span className="tabular">{shown ? d.idNumber : maskId(d.idNumber)}</span>{' '}
          <button type="button" className="font-medium text-accent hover:underline" onClick={() => setShown(!shown)}>
            {shown ? t('Hide') : t('Show')}
          </button>
          {(d.employer || d.citizenship || d.gender) && ' · '}
        </>
      )}
      {[d.employer, d.citizenship, d.gender && t(GENDER_LABEL[d.gender])].filter(Boolean).join(' · ')}
    </span>
  )
}

/** Typing or correcting one participant's details. Saved in full: a cleared field is removed. */
export function DetailsForm({ cls, studentKey, details, onDone }: { cls: WeeklyClass; studentKey: string; details: ParticipantDetails | undefined; onDone: () => void }) {
  const [form, setForm] = useState({
    idNumber: details?.idNumber ?? '',
    employer: details?.employer ?? '',
    citizenship: details?.citizenship ?? '',
    gender: details?.gender ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [field]: e.target.value })

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await saveDetails(cls, [[studentKey, tidyDetails(form)]])
      onDone()
    } catch (err) {
      setError(friendlyError(err))
      setBusy(false)
    }
  }

  const label = 'block text-xs font-medium text-muted'
  return (
    <form onSubmit={save} className="mt-2 mb-1 space-y-3 rounded-lg bg-canvas p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {(['idNumber', 'employer', 'citizenship'] as const).map((field) => (
          <label key={field} className={label}>
            {t(DETAIL_LABEL[field])}
            <input value={form[field]} onChange={set(field)} maxLength={DETAIL_MAX[field]} autoComplete="off" className={`${inputClass} mt-1 !h-10`} />
          </label>
        ))}
        <label className={label}>
          {t(DETAIL_LABEL.gender)}
          <select value={form.gender} onChange={set('gender')} className={`${inputClass} mt-1 !h-10`}>
            <option value="">{t('Not stated')}</option>
            {(Object.keys(GENDER_LABEL) as Gender[]).map((g) => (
              <option key={g} value={g}>{t(GENDER_LABEL[g])}</option>
            ))}
          </select>
        </label>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>{t('Cancel')}</Button>
        <Button type="submit" busy={busy}>{t('Save')}</Button>
      </div>
    </form>
  )
}
