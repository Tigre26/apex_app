import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUser } from '../auth';
import { bikeAlerts, bikeTotals, fromDateInput, newId, NO_BIKE, plannedStatus, reminderStatus, rideBike, toDateInput, type BikeAlert } from '../lib/bikes';
import { ACTIVITIES_CHANGED, allActivities, updateActivity } from '../lib/db';
import { n0 } from '../lib/format';
import { useLocation } from 'react-router-dom';
import type { Activity, Bike, LogEntry, Reminder } from '../lib/types';
import { useSettings } from '../settings';

/** Tutte le uscite, ricaricate quando cambiano (import, modifiche). */
function useActivities() {
  const user = useUser();
  const [acts, setActs] = useState<Activity[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      allActivities(user.uid)
        .then((l) => alive && setActs(l))
        .catch(() => alive && setActs([]));
    load();
    window.addEventListener(ACTIVITIES_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(ACTIVITIES_CHANGED, load);
    };
  }, [user.uid]);
  return acts;
}

const kmFmt = (v: number) => `${n0(v)} km`;
const num = (s: string) => {
  const v = parseFloat(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};
const leftLabel = (left: number) => (left > 0 ? `tra ${kmFmt(left)}` : left > -1 ? 'da fare adesso' : `in ritardo di ${kmFmt(-left)}`);
const MAINT_NAMES = ['Catena', 'Pneumatici', 'Pastiglie freni', 'Cassetta', 'Cavi del cambio', 'Liquido freni', 'Tagliando completo', 'Nastro manubrio'];

// ————— Impostazioni: le mie bici —————

export function BikesCard() {
  const { settings, save } = useSettings();
  const acts = useActivities();
  const bikes = settings.bikes ?? [];
  const totals = useMemo(() => bikeTotals(bikes, acts ?? []), [bikes, acts]);
  const [editing, setEditing] = useState<string | null>(null);
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));

  const saveBikes = (next: Bike[]) => save({ bikes: next });
  const patch = (id: string, p: Partial<Bike>) => saveBikes(bikes.map((b) => (b.id === id ? { ...b, ...p } : b)));

  function addBike() {
    const b: Bike = { id: newId(), name: '', startKm: 0, since: Math.round(Date.now() / 1000), isDefault: !bikes.some((x) => x.isDefault && !x.retired), reminders: [] };
    saveBikes([...bikes, b]);
    setEditing(b.id);
  }

  return (
    <div className="card bikes-card" id="bici">
      <h3>Le mie bici</h3>
      <p className="muted section-hint">
        Scrivi il nome e i km che ha adesso: da quel giorno le uscite si sommano da sole. Le uscite in bici all'aperto vanno sulla bici
        predefinita; per cambiarla apri l'uscita e scegli la bici.
      </p>
      {bikes.length === 0 && <p className="muted">Nessuna bici ancora.</p>}
      {bikes.map((b) =>
        editing === b.id ? (
          <BikeForm
            key={b.id}
            bike={b}
            onSave={(nb) => {
              // una sola predefinita
              saveBikes(bikes.map((x) => (x.id === nb.id ? nb : nb.isDefault ? { ...x, isDefault: false } : x)));
              setEditing(null);
            }}
            onCancel={() => {
              if (!b.name) saveBikes(bikes.filter((x) => x.id !== b.id));
              setEditing(null);
            }}
            onDelete={() => {
              if (confirm(`Eliminare la bici "${b.name || 'senza nome'}"? Le uscite restano, solo senza bici.`)) {
                saveBikes(bikes.filter((x) => x.id !== b.id));
                setEditing(null);
              }
            }}
          />
        ) : (
          <BikeView
            key={b.id}
            bike={b}
            total={totals.get(b.id) ?? b.startKm}
            loading={!acts}
            onEdit={() => setEditing(b.id)}
            onReminders={(reminders) => patch(b.id, { reminders })}
            onPatch={(p) => patch(b.id, p)}
          />
        ),
      )}
      <button type="button" className="btn wide" onClick={addBike}>
        + Aggiungi bici
      </button>
      <div className="bike-notify">
        {perm === 'granted' ? (
          <p className="muted section-hint">Notifiche attive: quando una manutenzione scade ti arriva un avviso.</p>
        ) : perm === 'denied' ? (
          <p className="muted section-hint">
            Le notifiche sono bloccate: per riceverle consentile per questo sito nelle impostazioni del browser o del telefono. Gli avvisi
            compaiono comunque nella home.
          </p>
        ) : perm === 'unsupported' ? (
          <p className="muted section-hint">Questo browser non supporta le notifiche: gli avvisi compaiono nella home.</p>
        ) : (
          <button type="button" className="btn small" onClick={() => Notification.requestPermission().then(setPerm)}>
            Attiva le notifiche delle manutenzioni
          </button>
        )}
      </div>
    </div>
  );
}

function BikeForm({ bike, onSave, onCancel, onDelete }: { bike: Bike; onSave: (b: Bike) => void; onCancel: () => void; onDelete: () => void }) {
  const [name, setName] = useState(bike.name);
  const [startKm, setStartKm] = useState(bike.startKm ? String(bike.startKm).replace('.', ',') : '');
  const [since, setSince] = useState(toDateInput(bike.since));
  const [isDefault, setIsDefault] = useState(!!bike.isDefault);
  const [retired, setRetired] = useState(!!bike.retired);
  const km = startKm.trim() ? num(startKm) : 0;
  const valid = name.trim() && Number.isFinite(km) && since;
  return (
    <form
      className="bike form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onSave({ ...bike, name: name.trim(), startKm: km, since: fromDateInput(since), isDefault: isDefault && !retired, retired });
      }}
    >
      <label>
        Nome
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="es. Bici da corsa" maxLength={60} />
      </label>
      <label>
        Km della bici a quella data
        <input inputMode="decimal" value={startKm} onChange={(e) => setStartKm(e.target.value)} placeholder="es. 4500" />
      </label>
      <label>
        Data da cui contare le uscite
        <input type="date" value={since} onChange={(e) => setSince(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={isDefault} disabled={retired} onChange={(e) => setIsDefault(e.target.checked)} /> Bici predefinita (le
        uscite in bici vanno su questa)
      </label>
      <label className="check">
        <input type="checkbox" checked={retired} onChange={(e) => setRetired(e.target.checked)} /> Non la uso più
      </label>
      <div className="row-buttons">
        <button className="btn primary" disabled={!valid}>
          Salva
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Annulla
        </button>
        {bike.name && (
          <button type="button" className="btn ghost danger" onClick={onDelete}>
            Elimina
          </button>
        )}
      </div>
    </form>
  );
}

function BikeView({
  bike,
  total,
  loading,
  onEdit,
  onReminders,
  onPatch,
}: {
  bike: Bike;
  total: number;
  loading: boolean;
  onEdit: () => void;
  onReminders: (r: Reminder[]) => void;
  onPatch: (p: Partial<Bike>) => void;
}) {
  const [adding, setAdding] = useState(false);
  const reminders = bike.reminders ?? [];
  return (
    <div className={'bike' + (bike.retired ? ' retired' : '')}>
      <div className="bike-head">
        <div>
          <b>{bike.name || 'Senza nome'}</b>
          {bike.isDefault && <span className="bike-tag">predefinita</span>}
          {bike.retired && <span className="bike-tag">non in uso</span>}
          <div className="bike-km">{loading ? '…' : kmFmt(total)}</div>
        </div>
        <button type="button" className="btn small ghost" onClick={onEdit}>
          Modifica
        </button>
      </div>
      {reminders.length > 0 && (
        <ul className="maint-list">
          {reminders.map((r) => {
            const s = reminderStatus(r, total);
            const cls = s.left <= 0 ? 'late' : s.left <= Math.max(100, r.everyKm * 0.05) ? 'soon' : '';
            return (
              <li key={r.id} className={cls}>
                <div className="maint-top">
                  <span>
                    <b>{r.name}</b> <span className="muted">ogni {kmFmt(r.everyKm)}</span>
                  </span>
                  <span className="maint-left">{leftLabel(s.left)}</span>
                </div>
                <div className="maint-bar">
                  <div style={{ width: `${s.frac * 100}%` }} />
                </div>
                <div className="maint-actions">
                  <span className="muted">
                    ultima a {kmFmt(r.doneKm)} · prossima a {kmFmt(s.due)}
                  </span>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      if (confirm(`Segnare "${r.name}" come fatta adesso, a ${kmFmt(total)}? La trovi anche nel diario.`))
                        onPatch({
                          // senza notifiedDue (Firestore non accetta campi "undefined")
                          reminders: reminders.map(({ notifiedDue: _n, ...x }) => (x.id === r.id ? { ...x, doneKm: Math.round(total) } : { ...x, ...(_n != null ? { notifiedDue: _n } : {}) })),
                          log: [{ id: newId(), text: r.name, date: Math.round(Date.now() / 1000), km: Math.round(total) }, ...(bike.log ?? [])],
                        });
                    }}
                  >
                    Fatta
                  </button>
                  <button
                    type="button"
                    className="btn small ghost"
                    aria-label={`Elimina ${r.name}`}
                    onClick={() => confirm(`Eliminare il promemoria "${r.name}"?`) && onReminders(reminders.filter((x) => x.id !== r.id))}
                  >
                    ✕
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? (
        <ReminderForm
          total={total}
          onSave={(r) => {
            onReminders([...reminders, r]);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        !bike.retired && (
          <button type="button" className="btn small" onClick={() => setAdding(true)}>
            + Manutenzione
          </button>
        )
      )}
      <BikeLog bike={bike} total={total} onChange={(log) => onPatch({ log })} />
    </div>
  );
}

function ReminderForm({ total, onSave, onCancel }: { total: number; onSave: (r: Reminder) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [every, setEvery] = useState('');
  const [done, setDone] = useState(String(Math.round(total)));
  const everyKm = num(every);
  const doneKm = num(done);
  const valid = name.trim() && everyKm > 0 && Number.isFinite(doneKm);
  return (
    <form
      className="maint-form form"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave({ id: newId(), name: name.trim(), everyKm, doneKm });
      }}
    >
      <label>
        Cosa
        <input autoFocus list="maint-names" value={name} onChange={(e) => setName(e.target.value)} placeholder="es. Catena" maxLength={60} />
        <datalist id="maint-names">
          {MAINT_NAMES.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      <label>
        Avvisami ogni (km)
        <input inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value)} placeholder="es. 3000" />
      </label>
      <label>
        Fatta l'ultima volta a (km della bici)
        <input inputMode="numeric" value={done} onChange={(e) => setDone(e.target.value)} />
      </label>
      <div className="row-buttons">
        <button className="btn primary" disabled={!valid}>
          Aggiungi
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Annulla
        </button>
      </div>
    </form>
  );
}

// ————— Uscita: quale bici —————

export function BikePicker({ act, onChange }: { act: Activity; onChange: (a: Activity) => void }) {
  const user = useUser();
  const { settings } = useSettings();
  const bikes = settings.bikes ?? [];
  if (!bikes.length) return null;
  const current = rideBike(act, bikes);
  const options = bikes.filter((b) => !b.retired || b.id === current?.id);
  const early = current && act.startTime < current.since;
  return (
    <label className="bike-picker">
      <BikeIcon />
      <select
        value={current?.id ?? NO_BIKE}
        onChange={async (e) => {
          const bikeId = e.target.value;
          onChange({ ...act, bikeId });
          await updateActivity(user.uid, act.id, { bikeId });
        }}
        aria-label="Bici usata"
      >
        {options.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
        <option value={NO_BIKE}>Nessuna bici</option>
      </select>
      {early && <span className="muted"> (prima della data di partenza: già nei km iniziali)</span>}
    </label>
  );
}

function BikeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5.5" cy="16.5" r="3.5" />
      <circle cx="18.5" cy="16.5" r="3.5" />
      <path d="M5.5 16.5 9 9h6l3.5 7.5M9 9 12 16.5h-6.5M15 9l-1.5-3H11" />
    </svg>
  );
}

// ————— Diario di manutenzione —————

const dateFmt = (sec: number) => new Date(sec * 1000).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
/** Toglie i campi vuoti (Firestore non accetta "undefined"). */
const clean = (e: LogEntry): LogEntry => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined && v !== false)) as unknown as LogEntry;

function BikeLog({ bike, total, onChange }: { bike: Bike; total: number; onChange: (log: LogEntry[]) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<{ entry?: LogEntry; planned: boolean } | null>(null);
  const log = bike.log ?? [];
  const planned = log.filter((e) => e.planned).sort((a, b) => (a.date ?? Infinity) - (b.date ?? Infinity) || (a.km ?? Infinity) - (b.km ?? Infinity));
  const done = log.filter((e) => !e.planned).sort((a, b) => (b.date ?? 0) - (a.date ?? 0) || (b.km ?? 0) - (a.km ?? 0));

  const put = (e: LogEntry) => {
    onChange(log.some((x) => x.id === e.id) ? log.map((x) => (x.id === e.id ? clean(e) : x)) : [clean(e), ...log]);
    setForm(null);
  };
  const remove = (e: LogEntry) => confirm(`Eliminare "${e.text}" dal diario?`) && onChange(log.filter((x) => x.id !== e.id));

  return (
    <div className="bike-log">
      <button type="button" className="bike-log-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>
          📒 Diario di manutenzione <span className="muted">({done.length} fatte{planned.length ? `, ${planned.length} da fare` : ''})</span>
        </span>
        <span className="muted">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <>
          {form ? (
            <LogForm total={total} planned={form.planned} entry={form.entry} onSave={put} onCancel={() => setForm(null)} />
          ) : (
            !bike.retired && (
              <div className="row-buttons">
                <button type="button" className="btn small" onClick={() => setForm({ planned: false })}>
                  + Lavoro fatto
                </button>
                <button type="button" className="btn small" onClick={() => setForm({ planned: true })}>
                  + Da fare
                </button>
              </div>
            )
          )}
          {planned.length > 0 && (
            <>
              <h4 className="log-title">Da fare</h4>
              <ul className="log-list">
                {planned.map((e) => {
                  const st = plannedStatus(e, total);
                  return (
                    <li key={e.id} className={'planned' + (st.late ? ' late' : st.soon ? ' soon' : '')}>
                      <div className="log-when">
                        {e.date != null && <span>entro il {dateFmt(e.date)}</span>}
                        {e.km != null && <span>a {kmFmt(e.km)}</span>}
                        {e.date == null && e.km == null && <span>quando capita</span>}
                      </div>
                      <div className="log-text">{e.text}</div>
                      <div className="log-actions">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setForm({ planned: false, entry: { id: e.id, text: e.text, date: Math.round(Date.now() / 1000), km: Math.round(total) } })}
                        >
                          Fatto
                        </button>
                        <button type="button" className="btn small ghost" onClick={() => setForm({ planned: true, entry: e })}>
                          Modifica
                        </button>
                        <button type="button" className="btn small ghost" aria-label="Elimina" onClick={() => remove(e)}>
                          ✕
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {done.length > 0 && (
            <>
              <h4 className="log-title">Fatti</h4>
              <ul className="log-list">
                {done.map((e) => (
                  <li key={e.id}>
                    <div className="log-when">
                      {e.date != null && <span>{dateFmt(e.date)}</span>}
                      {e.km != null && <span>{kmFmt(e.km)}</span>}
                    </div>
                    <div className="log-text">{e.text}</div>
                    <div className="log-actions">
                      <button type="button" className="btn small ghost" onClick={() => setForm({ planned: false, entry: e })}>
                        Modifica
                      </button>
                      <button type="button" className="btn small ghost" aria-label="Elimina" onClick={() => remove(e)}>
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!log.length && !form && <p className="muted section-hint">Ancora vuoto: segna qui i lavori fatti sulla bici e quelli da fare.</p>}
        </>
      )}
    </div>
  );
}

function LogForm({ total, planned, entry, onSave, onCancel }: { total: number; planned: boolean; entry?: LogEntry; onSave: (e: LogEntry) => void; onCancel: () => void }) {
  const [text, setText] = useState(entry?.text ?? '');
  const [date, setDate] = useState(entry?.date != null ? toDateInput(entry.date) : planned ? '' : toDateInput(Date.now() / 1000));
  const [km, setKm] = useState(entry?.km != null ? String(entry.km) : planned ? '' : String(Math.round(total)));
  const kmV = km.trim() ? num(km) : undefined;
  const valid = text.trim() && (kmV === undefined || Number.isFinite(kmV)) && (planned || date);
  return (
    <form
      className="maint-form form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onSave({
          id: entry?.id ?? newId(),
          text: text.trim(),
          date: date ? fromDateInput(date) : undefined,
          km: kmV !== undefined ? Math.round(kmV) : undefined,
          planned: planned || undefined,
        });
      }}
    >
      <b>{planned ? 'Lavoro da fare' : 'Lavoro fatto'}</b>
      <label>
        {planned ? 'Cosa devi fare' : 'Cosa hai fatto'}
        <textarea
          autoFocus
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={planned ? 'es. Cambiare pastiglie anteriori' : 'es. Cambiata catena e cassetta 11-30, pulita la trasmissione'}
          maxLength={1000}
        />
      </label>
      <label>
        {planned ? 'Entro il (facoltativo)' : 'Data'}
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label>
        {planned ? 'A quanti km della bici (facoltativo)' : 'Km della bici'}
        <input inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value)} placeholder={planned ? `adesso ne ha ${n0(total)}` : ''} />
      </label>
      {planned && <p className="muted section-hint">Quando mancano 3 giorni o 100 km compare nella campanella in alto.</p>}
      <div className="row-buttons">
        <button className="btn primary" disabled={!valid}>
          Salva
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Annulla
        </button>
      </div>
    </form>
  );
}

// ————— Avvisi —————

async function notify(title: string, body: string, tag: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(title, { body, tag, icon: '/icon-192.png', badge: '/icon-192.png' });
      return;
    }
  } catch {
    /* provo con la notifica semplice */
  }
  try {
    new Notification(title, { body, tag, icon: '/icon-192.png' });
  } catch {
    /* niente notifiche su questo dispositivo */
  }
}

/** Le cose da fare sulle bici, aggiornate quando cambiano uscite o impostazioni. */
function useBikeAlerts(): BikeAlert[] {
  const { settings } = useSettings();
  const acts = useActivities();
  return useMemo(() => (acts ? bikeAlerts(settings.bikes, bikeTotals(settings.bikes, acts)) : []), [acts, settings.bikes]);
}

/** Notifica una volta sola ogni manutenzione scaduta e ogni lavoro programmato in arrivo. */
export function MaintenanceWatcher() {
  const { settings, save } = useSettings();
  const alerts = useBikeAlerts();
  const bikes = settings.bikes;
  useEffect(() => {
    if (!bikes?.length) return;
    const fresh = alerts.filter((a) => (a.reminder ? a.late && a.reminder.notifiedDue !== a.due : a.entry && !a.entry.notified));
    if (!fresh.length) return;
    for (const a of fresh) notify(`Manutenzione: ${a.name}`, `${a.bike.name}: ${a.detail}.`, a.key);
    const rem = new Map(fresh.filter((a) => a.reminder).map((a) => [a.reminder!.id, a.due!]));
    const ent = new Set(fresh.filter((a) => a.entry).map((a) => a.entry!.id));
    save({
      bikes: bikes.map((b) => ({
        ...b,
        reminders: (b.reminders ?? []).map((r) => (rem.has(r.id) ? { ...r, notifiedDue: rem.get(r.id) } : r)),
        ...(b.log ? { log: b.log.map((e) => (ent.has(e.id) ? { ...e, notified: true } : e)) } : {}),
      })),
    }).catch(() => {});
  }, [alerts, bikes, save]);
  return null;
}

/** Riquadro nella home con le manutenzioni scadute o vicine. */
export function MaintenanceBanner() {
  const alerts = useBikeAlerts();
  if (!alerts.length) return null;
  return (
    <Link to="/impostazioni#bici" className="maint-banner card">
      <b>🔧 Manutenzioni</b>
      <ul>
        {alerts.slice(0, 4).map((a) => (
          <li key={a.key} className={a.late ? 'late' : 'soon'}>
            {a.name} · {a.bike.name}: {a.detail}
          </li>
        ))}
      </ul>
    </Link>
  );
}

/** Campanella in alto, vicino al logo: quante manutenzioni ci sono da fare, e l'elenco. */
export function MaintenanceBell() {
  const alerts = useBikeAlerts();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname, loc.hash]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !(e.target as HTMLElement).closest('.bell') && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const late = alerts.some((a) => a.late);
  return (
    <div className="bell">
      <button type="button" className="bell-btn" onClick={() => setOpen(!open)} aria-label={`Avvisi: ${alerts.length}`} aria-expanded={open}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {alerts.length > 0 && <span className={'bell-badge' + (late ? ' late' : '')}>{alerts.length}</span>}
      </button>
      {open && (
        <div className="bell-menu card">
          <b>Manutenzioni</b>
          {alerts.length ? (
            <ul>
              {alerts.map((a) => (
                <li key={a.key} className={a.late ? 'late' : 'soon'}>
                  <span className="bell-name">{a.name}</span>
                  <span className="muted">
                    {a.bike.name} · <span className="bell-detail">{a.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Niente da fare per ora.</p>
          )}
          <Link to="/impostazioni#bici" className="btn small wide">
            Apri le bici
          </Link>
        </div>
      )}
    </div>
  );
}
