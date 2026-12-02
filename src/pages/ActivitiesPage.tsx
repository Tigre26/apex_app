import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { Link } from "react-router-dom";
import type { User } from "firebase/auth";
import { useUser } from "../auth";
import { ACTIVITIES_CHANGED, allActivities } from "../lib/db";
import { MaintenanceBanner } from "../components/Bikes";
import { matches, searchText } from "../lib/search";
import type { Activity } from "../lib/types";
import {
  dateAt,
  duration,
  km,
  n0,
  prettyDevice,
  sportFull,
} from "../lib/format";
import { StaticMap } from "../components/StaticMap";
import { Avatar, SportIcon } from "../components/Avatar";

const PAGE = 30;
const RESULTS = 40;

const newestFirst = (a: Activity, b: Activity) => b.startTime - a.startTime;

/**
 * L'elenco resta in memoria quando si apre un'uscita: tornando indietro si riparte da dove si era,
 * con l'uscita aperta di nuovo nello stesso punto dello schermo.
 */
const feedCache: {
  uid?: string;
  /** Tutte le uscite, dalla più recente. */
  items: Activity[];
  /** Quante se ne vedono nell'elenco. */
  shown: number;
  lastId?: string;
  lastTop?: number;
  scrollY?: number;
  query: string;
  results: number;
} = { items: [], shown: PAGE, query: "", results: RESULTS };

// La posizione la gestisco io: il browser, ripristinandola per conto suo, la sbaglierebbe mentre l'elenco si carica.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

/** Da chiamare quando si apre un'uscita dall'elenco. */
function rememberOpened(id: string, el: HTMLElement) {
  feedCache.lastId = id;
  feedCache.lastTop = el.getBoundingClientRect().top;
  feedCache.scrollY = window.scrollY;
}

export function ActivitiesPage() {
  const user = useUser();
  const cached = feedCache.uid === user.uid && feedCache.items.length > 0;
  // L'elenco viene dall'elenco completo delle uscite (in memoria; dal server arrivano solo le novità).
  const [items, setItems] = useState<Activity[]>(cached ? feedCache.items : []);
  const [shown, setShown] = useState(cached ? feedCache.shown : PAGE);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const more = items.length > shown;

  // Ricerca: su tutte le uscite (caricate la prima volta che si scrive)
  const [query, setQuery] = useState(cached ? feedCache.query : "");
  const [limit, setLimit] = useState(cached ? feedCache.results : RESULTS);
  const searching = query.trim().length > 0;
  useEffect(() => {
    feedCache.query = query;
    feedCache.results = limit;
  }, [query, limit]);
  const index = useMemo(
    () => (searching && !loading ? items.map((a) => ({ a, t: searchText(a) })) : null),
    [searching, loading, items],
  );
  const found =
    searching && index
      ? index.filter((x) => matches(query, x.t)).map((x) => x.a)
      : null;

  useEffect(() => {
    feedCache.uid = user.uid;
    feedCache.items = items;
    feedCache.shown = shown;
  }, [user.uid, items, shown]);

  // Ritorno dall'uscita: rimetto l'elenco dov'era (prima che si veda la pagina).
  useLayoutEffect(() => {
    if (!cached) return;
    const id = feedCache.lastId;
    const el = id
      ? document.querySelector<HTMLElement>(`[data-act="${CSS.escape(id)}"]`)
      : null;
    if (el && feedCache.lastTop != null) {
      window.scrollTo(
        0,
        el.getBoundingClientRect().top + window.scrollY - feedCache.lastTop,
      );
    } else if (feedCache.scrollY != null) {
      window.scrollTo(0, feedCache.scrollY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(
    async (fresh = false) => {
      try {
        setItems((await allActivities(user.uid, fresh)).sort(newestFirst));
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [user.uid],
  );

  useEffect(() => {
    load();
    const reload = () => load();
    // tornando sull'app controllo le novità (poche letture: solo uscite nuove o cambiate)
    const onVisible = () => document.visibilityState === "visible" && load(true);
    window.addEventListener(ACTIVITIES_CHANGED, reload);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(ACTIVITIES_CHANGED, reload);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  if (!loading && !error && items.length === 0 && !searching)
    return (
      <div className="empty-state">
        <h2>Nessuna uscita</h2>
        <p className="muted">
          Collega Garmin o importa i tuoi file FIT dalla pagina Importa.
        </p>
        <Link className="btn primary" to="/importa">
          Importa uscite
        </Link>
      </div>
    );

  return (
    <div className="feed">
      <MaintenanceBanner />
      <div className="feed-search">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle
            cx="10.5"
            cy="10.5"
            r="6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M15.5 15.5L21 21"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(RESULTS);
          }}
          placeholder="Cerca per titolo o data (es. 12/05/2022)"
          aria-label="Cerca uscite per titolo o data"
          enterKeyHint="search"
        />
        {query && (
          <button
            className="feed-search-clear"
            onClick={() => setQuery("")}
            aria-label="Cancella la ricerca"
          >
            ×
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {searching ? (
        !found ? (
          <div className="spinner" />
        ) : (
          <>
            <p className="muted feed-found">
              {found.length === 0
                ? "Nessuna uscita trovata."
                : found.length === 1
                  ? "1 uscita trovata"
                  : `${found.length} uscite trovate`}
            </p>
            <ul className="feed-list">
              {found.slice(0, limit).map((a) => (
                <li
                  key={a.id}
                  data-act={a.id}
                  onClickCapture={(e) => rememberOpened(a.id, e.currentTarget)}
                >
                  <FeedCard a={a} user={user} />
                </li>
              ))}
            </ul>
            {found.length > limit && (
              <button
                className="btn wide"
                onClick={() => setLimit(limit + RESULTS)}
              >
                Mostra altre
              </button>
            )}
          </>
        )
      ) : (
        <>
          <ul className="feed-list">
            {items.slice(0, shown).map((a) => (
              <li
                key={a.id}
                data-act={a.id}
                onClickCapture={(e) => rememberOpened(a.id, e.currentTarget)}
              >
                <FeedCard a={a} user={user} />
              </li>
            ))}
          </ul>
          {loading && <div className="spinner" />}
          {more && !loading && (
            <button className="btn wide" onClick={() => setShown(shown + PAGE)}>
              Carica altre
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function FeedCard({ a, user }: { a: Activity; user: User }) {
  return (
    <Link to={`/uscita/${a.id}`} className="feed-card">
      <div className="feed-head">
        <Avatar user={user} size={48} />
        <div className="feed-who">
          <div className="feed-name">{user.displayName ?? "Io"}</div>
          <div className="feed-meta">
            {dateAt(a.startTime, a.tzOffset)}
            {a.device ? ` · ${prettyDevice(a.device)}` : ""}
          </div>
          <div className="feed-meta">
            <SportIcon sport={a.sport} /> {sportFull(a.sport, a.subSport)}
          </div>
        </div>
      </div>
      <h2 className="feed-title">{a.name}</h2>
      <div className="feed-stats">
        <div>
          <span>Distanza</span>
          <b>{km(a.distance)} km</b>
        </div>
        <div>
          <span>Disl.</span>
          <b>{n0(a.elevGain)} m</b>
        </div>
        <div>
          <span>Tempo</span>
          <b>{hm(a.movingTime)}</b>
        </div>
        {a.hasPower && (
          <div>
            <span>Potenza</span>
            <b>{n0(a.avgPower)} W</b>
          </div>
        )}
      </div>
      <StaticMap preview={a.preview} />
    </Link>
  );
}

/** "1 h 7 m" come Strava; sotto l'ora "42 m 10 s". */
function hm(sec: number): string {
  if (!Number.isFinite(sec)) return duration(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h} h ${m} m` : `${m} m ${Math.round(sec % 60)} s`;
}
