import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { safeFileName } from '../lib/storage';

// One profile editor for every partner role (sponsor, vendor, venue, crew,
// volunteer — *_profiles tables, 0006/0011/0047). Shared fields first, then
// the role's own; private fields are marked; sponsors and venues may publish
// a page (public_partners, 0047 — shown only once Tangy has approved them).

const SHARED_PUBLIC = [
  ['tagline', 'Tagline', { max: 160, hint: 'One line about you' }],
  ['description', 'About', { textarea: true, max: 2000 }],
  ['city', 'City', { max: 120 }],
  ['website', 'Website', { url: true }],
  ['instagram', 'Instagram', { url: true }],
];

export const PARTNER_ROLES = {
  sponsor: {
    table: 'sponsor_profiles', nameKey: 'organization_name', nameLabel: 'Organization name', photoLabel: 'Logo', publicKind: 'sponsor',
    fields: [['contact_designation', 'Your designation', { private: true, max: 120 }]],
    readOnly: [['sponsorship_tier', 'Sponsorship tier', 'Set by the Tangy team']],
  },
  vendor: {
    table: 'vendor_profiles', nameKey: 'business_name', nameLabel: 'Business name', photoLabel: 'Logo',
    fields: [['category', 'Category', { max: 120, hint: 'e.g. Food, Chai, Merch' }], ['phone', 'Phone', { private: true, tel: true }], ['gstin', 'GSTIN', { private: true, max: 15 }]],
  },
  venue: {
    table: 'venue_profiles', nameKey: 'property_name', nameLabel: 'Property name', photoLabel: 'Photo', publicKind: 'venue',
    fields: [['capacity', 'Capacity', { number: true, hint: 'Guests seated or standing' }], ['location', 'Address', { private: true, textarea: true, max: 500, hint: 'Never shown publicly — only the city is' }]],
  },
  crew: {
    table: 'crew_profiles', photoLabel: 'Photo',
    fields: [['department', 'Department', { max: 120 }], ['shift_preference', 'Shift preference', { max: 120 }], ['certifications', 'Certifications', { textarea: true, max: 1000 }]],
  },
  volunteer: {
    table: 'volunteer_profiles', photoLabel: 'Photo',
    fields: [['availability', 'Availability', { max: 200 }], ['skills', 'Skills', { max: 500 }], ['emergency_contact', 'Emergency contact', { private: true, max: 200, hint: 'Name and phone — only the Tangy team sees this' }]],
  },
};

const MAX_IMAGE = 5 * 1024 * 1024;
const isUrl = (v) => !v || /^https:\/\/\S+$/.test(v);
// Accept "instagram.com/x" and "www.site.in" by adding https://.
const normalizeUrl = (v) => {
  const t = (v || '').trim();
  if (!t) return '';
  if (/^http:\/\//i.test(t)) return t.replace(/^http:\/\//i, 'https://');
  return /^https:\/\//i.test(t) ? t : `https://${t}`;
};

const inputCls = 'w-full p-3 bg-[#F5E9C9] border-2 border-[#11100C] outline-none focus:border-[#B94717] disabled:opacity-60';

export function PartnerProfileEditor({ role, userId, readOnly = false, onSaved }) {
  const cfg = PARTNER_ROLES[role];
  const keys = [...(cfg.nameKey ? [cfg.nameKey] : []), 'avatar_url', ...SHARED_PUBLIC.map(([k]) => k), ...cfg.fields.map(([k]) => k), ...(cfg.publicKind ? ['is_public', 'slug', 'cover_url'] : [])];
  const [row, setRow] = useState(null);
  const [form, setForm] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [uploading, setUploading] = useState('');
  const fileRefs = { avatar_url: useRef(null), cover_url: useRef(null) };

  const load = async () => {
    if (!isSupabaseConfigured || !userId) return;
    const { data, error } = await supabase.from(cfg.table).select('*').eq('id', userId).maybeSingle();
    if (error) { setLoadError('Could not load your profile.'); return; }
    setRow(data || {});
    setForm(Object.fromEntries(keys.map((k) => [k, data?.[k] ?? (k === 'is_public' ? false : '')])));
  };
  useEffect(() => { load(); }, [role, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError) return <div role="alert" className="p-4 border-2 border-dashed border-[#B94717] text-xs font-bold">{loadError}</div>;
  if (!form) return <div className="p-6 text-center font-mono text-[11px] opacity-70">LOADING PROFILE…</div>;
  if (row && !row.id && !readOnly) {
    return <div className="p-4 border-2 border-dashed border-[#C99A2E]/60 text-xs">Your profile is created when Tangy approves your application.</div>;
  }

  // Completeness: every shared + role field counts once; the photo too.
  const counted = [...(cfg.nameKey ? [cfg.nameKey] : []), 'avatar_url', ...SHARED_PUBLIC.map(([k]) => k), ...cfg.fields.map(([k]) => k)];
  const labelOf = (k) => (k === cfg.nameKey ? cfg.nameLabel : k === 'avatar_url' ? cfg.photoLabel : [...SHARED_PUBLIC, ...cfg.fields].find(([x]) => x === k)?.[1] || k);
  const missing = counted.filter((k) => form[k] === '' || form[k] == null);
  const percent = Math.round(((counted.length - missing.length) / counted.length) * 100);
  const dirty = row && keys.some((k) => String(form[k] ?? '') !== String(row[k] ?? (k === 'is_public' ? false : '')));

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(null); };

  const upload = async (key, e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setMsg({ ok: false, text: 'Please choose an image file.' }); return; }
    if (file.size > MAX_IMAGE) { setMsg({ ok: false, text: 'Images must be 5 MB or smaller.' }); return; }
    setUploading(key); setMsg(null);
    try {
      const path = `${userId}/${key === 'cover_url' ? 'cover' : 'photo'}-${Date.now()}-${safeFileName(file.name)}`;
      const { error } = await supabase.storage.from('partner-avatars').upload(path, file, { upsert: true, contentType: file.type });
      if (error) throw error;
      const url = supabase.storage.from('partner-avatars').getPublicUrl(path).data.publicUrl;
      const { error: e2 } = await supabase.from(cfg.table).update({ [key]: url }).eq('id', userId);
      if (e2) throw e2;
      setRow((r) => ({ ...r, [key]: url }));
      setForm((f) => ({ ...f, [key]: url }));
      setMsg({ ok: true, text: '✓ IMAGE UPDATED' });
    } catch (err) { setMsg({ ok: false, text: err.message || 'Upload failed.' }); }
    finally { setUploading(''); }
  };

  const save = async (e) => {
    e.preventDefault();
    if (readOnly) return;
    const urlKeys = SHARED_PUBLIC.filter(([, , o]) => o.url).map(([k]) => k);
    const next = { ...form, ...Object.fromEntries(urlKeys.map((k) => [k, normalizeUrl(form[k])])) };
    const bad = urlKeys.filter((k) => !isUrl(next[k]));
    if (bad.length) { setMsg({ ok: false, text: `Check these links: ${bad.join(', ')}.` }); return; }
    if (cfg.nameKey && !String(next[cfg.nameKey]).trim()) { setMsg({ ok: false, text: `${cfg.nameLabel} is required.` }); return; }
    // Only send what changed; read-only and generated fields never.
    const payload = {};
    for (const k of keys) {
      if (['slug', 'avatar_url', 'cover_url'].includes(k)) continue;
      const v = typeof next[k] === 'string' ? next[k].trim() : next[k];
      const out = k === 'capacity' ? (v === '' || v == null ? null : Number(v)) : v === '' ? null : v;
      if (String(out ?? '') !== String(row[k] ?? '')) payload[k] = out;
    }
    if (!Object.keys(payload).length) { setMsg({ ok: true, text: '✓ NOTHING TO SAVE' }); return; }
    setSaving(true);
    const { data, error } = await supabase.from(cfg.table).update(payload).eq('id', userId).select();
    setSaving(false);
    if (error || !data?.length) {
      setMsg({ ok: false, text: error?.message?.includes('tier') ? error.message : error ? 'Could not save — please check the fields and try again.' : 'Your profile is not set up yet — contact the Tangy team.' });
      return;
    }
    setRow(data[0]);
    setForm(Object.fromEntries(keys.map((k) => [k, data[0][k] ?? (k === 'is_public' ? false : '')])));
    setMsg({ ok: true, text: '✓ PROFILE SAVED' });
    onSaved?.(data[0]);
  };

  const renderField = ([k, label, o = {}]) => (
    <label key={k} className={`block ${o.textarea ? 'sm:col-span-2' : ''}`}>
      <span className="flex items-center gap-2 text-[10px] font-bold uppercase mb-1">
        {label}
        {o.private && <span className="px-1.5 py-0.5 border border-[#11100C]/40 text-[9px] tracking-wider opacity-70">Private</span>}
      </span>
      {o.textarea
        ? <textarea disabled={readOnly} rows={k === 'description' ? 4 : 3} maxLength={o.max} value={form[k] ?? ''} onChange={(e) => set(k, e.target.value)} className={`${inputCls} resize-y`} />
        : <input disabled={readOnly} type={o.number ? 'number' : o.tel ? 'tel' : 'text'} min={o.number ? 0 : undefined} maxLength={o.max} inputMode={o.url ? 'url' : undefined}
            placeholder={o.url ? 'https://…' : undefined} value={form[k] ?? ''} onChange={(e) => set(k, e.target.value)} className={inputCls} />}
      {(o.hint || (o.max && o.textarea)) && (
        <span className="flex justify-between gap-2 text-[10px] opacity-60 mt-1">
          <span>{o.hint}</span>{o.max && o.textarea && <span>{String(form[k] ?? '').length}/{o.max}</span>}
        </span>
      )}
    </label>
  );

  const publicHref = cfg.publicKind && row?.slug ? `/partners/${cfg.publicKind}/${row.slug}` : null;

  return (
    <form onSubmit={save} className="max-w-3xl flex flex-col gap-5 text-xs" data-partner-profile={role}>
      {/* Completeness */}
      <div className="bg-[#181614] text-[#E7D5A4] border-2 border-[#C99A2E]/50 p-4">
        <div className="flex items-center gap-3">
          <span className="text-[10px] font-bold uppercase tracking-widest text-[#C99A2E]">Profile</span>
          <div className="flex-1 h-2 bg-[#E7D5A4]/10 overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Profile completion">
            <div className="h-full bg-[#C99A2E]" style={{ width: `${percent}%` }} />
          </div>
          <span className="font-condensed text-xl tabular-nums" data-completion={percent}>{percent}%</span>
        </div>
        {missing.length > 0 && <p className="mt-2 mb-0 text-[11px] opacity-75">Still to add: {missing.map(labelOf).join(', ')}.</p>}
      </div>

      <div className="bg-[#E7D5A4] text-[#11100C] border-2 border-[#11100C] p-5 sm:p-6 shadow-[4px_4px_0px_#11100C] flex flex-col gap-5">
        {/* Images */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-20 h-20 shrink-0 bg-[#11100C] border-2 border-[#11100C] overflow-hidden flex items-center justify-center text-[#E7D5A4] font-condensed text-2xl">
            {form.avatar_url ? <img src={form.avatar_url} alt="" className="w-full h-full object-cover" /> : (String(form[cfg.nameKey] || '?')[0] || '?').toUpperCase()}
          </div>
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <input ref={fileRefs.avatar_url} type="file" accept="image/*" className="hidden" onChange={(e) => upload('avatar_url', e)} data-photo-input />
              <button type="button" disabled={!!uploading} onClick={() => fileRefs.avatar_url.current?.click()} className="min-h-[44px] px-3 border-2 border-[#11100C] font-bold uppercase text-[10px] tracking-widest hover:bg-[#11100C] hover:text-[#E7D5A4] disabled:opacity-60">
                {uploading === 'avatar_url' ? 'Uploading…' : form.avatar_url ? `Change ${cfg.photoLabel.toLowerCase()}` : `Add ${cfg.photoLabel.toLowerCase()}`}
              </button>
              {cfg.publicKind && (
                <>
                  <input ref={fileRefs.cover_url} type="file" accept="image/*" className="hidden" onChange={(e) => upload('cover_url', e)} data-cover-input />
                  <button type="button" disabled={!!uploading} onClick={() => fileRefs.cover_url.current?.click()} className="min-h-[44px] px-3 border-2 border-[#11100C] font-bold uppercase text-[10px] tracking-widest hover:bg-[#11100C] hover:text-[#E7D5A4] disabled:opacity-60">
                    {uploading === 'cover_url' ? 'Uploading…' : form.cover_url ? 'Change cover' : 'Add cover image'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {cfg.nameKey && renderField([cfg.nameKey, cfg.nameLabel, { max: 160 }])}
          {SHARED_PUBLIC.map(renderField)}
          {cfg.fields.map(renderField)}
          {(cfg.readOnly || []).map(([k, label, hint]) => (
            <div key={k}>
              <span className="block text-[10px] font-bold uppercase mb-1">{label}</span>
              <div className="p-3 border-2 border-dashed border-[#11100C]/40">{row?.[k] || '—'}</div>
              <span className="block text-[10px] opacity-60 mt-1">{hint}</span>
            </div>
          ))}
        </div>

        {/* Public page */}
        {cfg.publicKind && (
          <div className="border-t-2 border-dashed border-[#11100C]/30 pt-4 flex flex-col gap-2">
            <label className="flex items-start gap-3 cursor-pointer min-h-[44px]">
              <input type="checkbox" disabled={readOnly} checked={!!form.is_public} onChange={(e) => set('is_public', e.target.checked)} className="mt-0.5 w-5 h-5 accent-[#B94717]" data-public-toggle />
              <span>
                <span className="block font-bold uppercase text-[11px]">Show a public page on Tangy</span>
                <span className="block text-[11px] opacity-70">Shows your name, {cfg.photoLabel.toLowerCase()}, tagline, about, city{role === 'venue' ? ', capacity' : ''} and links. Fields marked Private never appear.</span>
              </span>
            </label>
            {row?.is_public && publicHref && <Link to={publicHref} className="self-start underline font-bold text-[11px]">View your public page →</Link>}
          </div>
        )}

        {msg && <div role="status" className={msg.ok ? 'p-2 bg-[#10b981]/20 border border-[#10b981]/40 text-[#0f5132] text-[10px] font-bold' : 'p-2 bg-[#ef4444]/15 border border-[#ef4444]/50 text-[#7f1d1d] text-[10px] font-bold'}>{msg.text}</div>}
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={saving || !dirty} className="min-h-[44px] px-6 bg-[#11100C] text-[#E7D5A4] hover:bg-[#B94717] disabled:opacity-50 font-bold uppercase tracking-widest border-2 border-[#11100C]">{saving ? 'SAVING…' : 'SAVE PROFILE'}</button>
            {dirty && !saving && <span className="text-[10px] opacity-70">Unsaved changes</span>}
          </div>
        )}
      </div>
    </form>
  );
}
