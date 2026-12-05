import { type FormEvent, useEffect, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { GoogleButton } from '../components/GoogleButton'
import { AuthShell } from '../components/AuthShell'
import { Button, ErrorNote, Field, PageLoader, friendlyError } from '../components/ui'
import { createAccount, createOrganisationProfile, joinOrganisationProfile, lookupInvite, signOut } from '../data/account'
import { useAuth } from '../hooks/useAuth'
import { t, tPlain } from '../lib/i18n'
import { EDITIONS, type EditionId, editionById, rememberEdition, rememberedEdition } from '../lib/editions'
import { setPurpose } from '../lib/purpose'

/** The three cards at the top of the form. */
const PICK: Record<EditionId, { icon: string; title: string; text: string }> = {
  lecturers: { icon: '🎓', title: 'Lecturer', text: 'Classes and semesters' },
  trainers: { icon: '🧑‍🏫', title: 'Trainer', text: 'Courses and workshops' },
  workplace: { icon: '🏢', title: 'Workplace', text: 'Staff clock-in' },
}

export function Signup() {
  const { loading, user, profile } = useAuth()
  const [params] = useSearchParams()
  const [code, setCode] = useState(params.get('join')?.toUpperCase() ?? '')
  const [joining, setJoining] = useState(Boolean(params.get('join')))
  const [inviteOrg, setInviteOrg] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [organisation, setOrganisation] = useState('')
  // The landing page they came from picks what they are signing up for, but the choice is shown
  // as three cards and can be changed here: it cannot be changed after the account is made.
  const [editionId, setEditionId] = useState<EditionId>(() => (editionById(params.get('for')) ?? rememberedEdition()).id)
  const edition = editionById(editionId) ?? rememberedEdition()
  useEffect(() => rememberEdition(edition.id), [edition])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // True while this form is creating a brand-new account (as opposed to finishing an old one).
  const [fresh, setFresh] = useState(false)

  // Show which organisation an invite code belongs to before the user commits.
  useEffect(() => {
    setInviteOrg(null)
    if (!joining || code.trim().length < 6) return
    let stale = false
    lookupInvite(code)
      .then((invite) => !stale && setInviteOrg(invite?.organisationName ?? null))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [joining, code])

  useEffect(() => {
    if (user?.displayName) setName((n) => n || user.displayName || '')
  }, [user])

  if (!profile) setPurpose(edition.purpose)

  // While submitting, keep the form (with its busy button) on screen instead of flashing a loader.
  if (loading && !busy) return <PageLoader />
  if (user && profile) return <Navigate to="/app" replace />

  // A signed-in user without a profile is finishing a sign-up that was interrupted.
  const finishing = Boolean(user) && !fresh

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (joining && !(await lookupInvite(code))) throw new Error(t('That invite code is not valid.'))
      if (!finishing) {
        setFresh(true)
        await createAccount(name, email, password)
      }
      if (joining) await joinOrganisationProfile(name, code)
      else await createOrganisationProfile(name, organisation || `${name.trim()}'s sessions`, edition.purpose)
    } catch (err) {
      setError(friendlyError(err))
      setBusy(false)
      setFresh(false)
    }
  }

  return (
    <AuthShell
      footer={
        finishing ? (
          <button onClick={() => signOut()}>{t('Use a different account')}</button>
        ) : (
          <>
            {t('Already have an account?')} <Link to="/login">{t('Log in')}</Link>
          </>
        )
      }
    >
        <h1 className="font-display text-3xl font-bold tracking-tight">{finishing ? t('Finish setting up') : t('Create your account')}</h1>
        <p className="mt-1 text-sm text-muted">
          {joining ? t('Join your organisation as a lecturer.') : t('Free to start. Ready in under a minute.')}
        </p>
        {finishing && user?.email && (
          <div className="mt-3 rounded-lg bg-[#fff4d6] px-3 py-2.5 text-sm text-[#8a5a00]">
            <p>
              {t('You are signed in as {email}. There is no Dobry account for this email yet.', { email: user.email })}
            </p>
            <p className="mt-1">
              {t('Already use Dobry with another email? Do not continue here: it would make a second, separate account.')}{' '}
              <button type="button" onClick={() => signOut()} className="font-semibold underline underline-offset-2">{t('Use a different account')}</button>
            </p>
          </div>
        )}
        {!joining && (
          <fieldset className="mt-5">
            <legend className="text-sm font-semibold">{t('What will you use Dobry for?')}</legend>
            <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup">
              {EDITIONS.map((e) => {
                const on = e.id === edition.id
                return (
                  <button
                    key={e.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setEditionId(e.id)}
                    className={`rounded-xl border-2 px-2 py-3 text-center transition-colors ${on ? 'border-accent bg-accent/10' : 'border-line hover:border-accent/50'}`}
                  >
                    <span className="block text-2xl" aria-hidden>{PICK[e.id].icon}</span>
                    <span className={`mt-1 block text-sm font-semibold ${on ? 'text-accent' : ''}`}>{tPlain(PICK[e.id].title)}</span>
                    <span className="mt-0.5 block text-[11px] leading-tight text-muted">{tPlain(PICK[e.id].text)}</span>
                  </button>
                )
              })}
            </div>
            <p className="mt-2 text-xs text-muted">{t('Choose carefully: this sets up your screens and reports.')}</p>
          </fieldset>
        )}
        {!finishing && (
          <div className="mt-6">
            <GoogleButton onError={setError} />
          </div>
        )}
        <form onSubmit={submit} className="mt-4 space-y-4">
          <Field label={t('Your name')} autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          {joining ? (
            <div>
              <Field
                label={t('Invite code')}
                required
                autoCapitalize="characters"
                maxLength={12}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              {inviteOrg && <p className="mt-1.5 text-sm text-good">{t('Joining {name}', { name: inviteOrg })}</p>}
            </div>
          ) : (
            <Field
              label={t('Organisation')}
              hint={t('Optional')}
              placeholder={t(edition.orgPlaceholder)}
              maxLength={100}
              value={organisation}
              onChange={(e) => setOrganisation(e.target.value)}
            />
          )}
          {!finishing && (
            <>
              <Field label={t('Email')} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              <Field label={t('Password')} type="password" autoComplete="new-password" required minLength={6} hint={t('6+ characters')} value={password} onChange={(e) => setPassword(e.target.value)} />
            </>
          )}
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" variant="sun" size="lg" block busy={busy}>
            {finishing ? t('Continue') : joining ? t('Join') : t('Start Free')}
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-muted">
          {t('By continuing you agree to our')} <Link to="/terms" className="font-medium text-accent">{t('Terms')}</Link> {t('and')} <Link to="/privacy" className="font-medium text-accent">{t('Privacy Policy')}</Link>.
        </p>
        <button onClick={() => setJoining(!joining)} className="mt-4 w-full text-center text-sm font-medium text-accent">
          {joining ? t('Set up a new organisation instead') : t('Have an invite code from your organisation?')}
        </button>
    </AuthShell>
  )
}
