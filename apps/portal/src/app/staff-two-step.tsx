"use client";

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {ArrowUpRight, Check, Download, LockKeyhole, X} from '@/components/icons';
import {qrSvgPath} from '@/lib/qr';
import PasswordInput from './password-input';

type Status = {enabled: boolean; recoveryCodesLeft: number};
type Stage = {kind: 'loading'} | {kind: 'off'} | {kind: 'scan'; secret: string; uri: string} | {kind: 'codes'; codes: string[]} | {kind: 'on'; left: number} | {kind: 'failed'};

async function call<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {cache: 'no-store'});
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Object.values((data.errors ?? {}) as Record<string, string[]>)[0]?.[0] ?? data.message ?? 'Please try again.');
  return data as T;
}

function QrCode({text}: {text: string}) {
  const {path, size} = qrSvgPath(text);
  return <svg className="two-step-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff"/><path d={path} fill="#123c45"/></svg>;
}

/** Account menu item: turn two-step sign-in (authenticator app code after the password) on or off. */
export default function StaffTwoStep() {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>({kind: 'loading'});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    call<Status>('/api/staff-two-step').then(s => setStage(s.enabled ? {kind: 'on', left: s.recoveryCodesLeft} : {kind: 'off'}), () => setStage({kind: 'failed'}));
  }, [open]);
  const close = () => {setOpen(false); setStage({kind: 'loading'}); setError(''); setCopied(false); trigger.current?.focus();};
  const run = (work: (form: FormData) => Promise<void>) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (busy) return;
    const form = new FormData(event.currentTarget); setBusy(true); setError('');
    try {await work(form);} catch (failure) {setError(failure instanceof Error ? failure.message : 'Please try again.');} finally {setBusy(false);}
  };
  const start = run(async form => {const r = await call<{secret: string; uri: string}>('/api/staff-two-step/setup', {password: form.get('password')}); setStage({kind: 'scan', ...r});});
  const confirm = run(async form => {const r = await call<{recoveryCodes: string[]}>('/api/staff-two-step/confirm', {code: form.get('code')}); setStage({kind: 'codes', codes: r.recoveryCodes});});
  const disable = run(async form => {await call('/api/staff-two-step/disable', {password: form.get('password'), code: form.get('code')}); setStage({kind: 'off'});});
  const codesText = (codes: string[]) => `NY Atelier staff recovery codes\nEach code works once if you can't use your authenticator app.\n\n${codes.join('\n')}\n`;
  const errorLine = error && <p role="alert" className="collection-error">{error}</p>;

  let body;
  switch (stage.kind) {
    case 'loading': body = <p>Checking your account…</p>; break;
    case 'failed': body = <p>Two-step sign-in settings are unavailable. Close this and try again.</p>; break;
    case 'off': body = <>
      <p>After your password, NY Office will also ask for a 6-digit code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password. Someone who learns your password still can’t sign in.</p>
      <form onSubmit={start}><label>Confirm your password<PasswordInput name="password" autoComplete="current-password" required maxLength={255}/></label>{errorLine}<button type="submit" className="two-step-primary" disabled={busy}>{busy ? 'Checking…' : 'Set up two-step sign-in'}</button></form>
    </>; break;
    case 'scan': body = <>
      <p><strong>1.</strong> In your authenticator app, add an account and scan this code.</p>
      <QrCode text={stage.uri}/>
      <p className="two-step-key">Can’t scan? Enter this key: <code>{stage.secret.match(/.{1,4}/g)!.join(' ')}</code></p>
      <a className="two-step-link" href={stage.uri}>Open in an authenticator app on this device<ArrowUpRight size={16}/></a>
      <form onSubmit={confirm}><label><span><strong>2.</strong> Enter the 6-digit code it shows</span><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required maxLength={7} placeholder="123456" spellCheck={false}/></label>{errorLine}<button type="submit" className="two-step-primary" disabled={busy}>{busy ? 'Checking…' : 'Turn on'}</button></form>
    </>; break;
    case 'codes': body = <>
      <p className="two-step-done"><Check size={18}/>Two-step sign-in is on. Other devices have been signed out.</p>
      <p>Save these recovery codes somewhere safe, away from your phone. Each works once if you lose your phone. They won’t be shown again.</p>
      <ol className="two-step-codes">{stage.codes.map(code => <li key={code}><code>{code}</code></li>)}</ol>
      <div className="two-step-actions">
        <button type="button" onClick={async () => {await navigator.clipboard.writeText(codesText(stage.codes)); setCopied(true);}}>{copied ? <><Check size={16}/>Copied</> : 'Copy codes'}</button>
        <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(codesText(stage.codes))}`} download="ny-atelier-recovery-codes.txt"><Download size={16}/>Download</a>
        <button type="button" className="two-step-primary" onClick={close}>I’ve saved them</button>
      </div>
    </>; break;
    case 'on': body = <>
      <p className="two-step-done"><Check size={18}/>Two-step sign-in is on.</p>
      <p>{stage.left} recovery {stage.left === 1 ? 'code' : 'codes'} left.{stage.left <= 3 ? ' To get new ones, turn two-step sign-in off and on again.' : ''}</p>
      <form onSubmit={disable}><p>To turn it off, enter your password and a code from your app (or a recovery code).</p><label>Password<PasswordInput name="password" autoComplete="current-password" required maxLength={255}/></label><label>Code<input name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={32} spellCheck={false}/></label>{errorLine}<button type="submit" className="two-step-secondary" disabled={busy}>{busy ? 'Turning off…' : 'Turn off two-step sign-in'}</button></form>
    </>; break;
  }
  return <>
    <button ref={trigger} type="button" className="staff-account-action" aria-haspopup="dialog" onClick={() => setOpen(true)}><LockKeyhole size={20}/><span>Two-step sign-in</span></button>
    {open && <dialog ref={dialog} className="web-app-install-dialog two-step-dialog" aria-label="Two-step sign-in" onCancel={event => {if (stage.kind === 'codes') event.preventDefault(); else close();}}>
      <header><h2>Two-step sign-in</h2>{stage.kind !== 'codes' && <button type="button" aria-label="Close two-step sign-in" onClick={close}><X size={20}/></button>}</header>
      {body}
    </dialog>}
  </>;
}
