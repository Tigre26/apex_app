import { lazy, Suspense } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { firebaseConfigured } from './firebase';
import { SettingsProvider } from './settings';
import { LoginPage } from './pages/LoginPage';
import { DeniedPage } from './pages/DeniedPage';
import { ActivitiesPage } from './pages/ActivitiesPage';
import { SettingsPage } from './pages/SettingsPage';
import { Logo } from './components/Logo';
import { GarminAutoSync } from './components/GarminSync';
import { MaintenanceWatcher } from './components/Bikes';

const ActivityPage = lazy(() => import('./pages/ActivityPage').then((m) => ({ default: m.ActivityPage })));
const SegmentsPage = lazy(() => import('./pages/SegmentsPage').then((m) => ({ default: m.SegmentsPage })));
const SegmentPage = lazy(() => import('./pages/SegmentsPage').then((m) => ({ default: m.SegmentPage })));
const SegmentEditorPage = lazy(() => import('./pages/SegmentEditorPage').then((m) => ({ default: m.SegmentEditorPage })));
const AnalysisPage = lazy(() => import('./pages/AnalysisPage').then((m) => ({ default: m.AnalysisPage })));
const ImportPage = lazy(() => import('./pages/ImportPage').then((m) => ({ default: m.ImportPage })));

export function App() {
  const auth = useAuth();
  if (!firebaseConfigured)
    return (
      <div className="center-page">
        <Logo size={48} />
        <h1>Apex</h1>
        <p>Manca la configurazione di Firebase.</p>
        <p className="muted">
          Copia <code>.env.example</code> in <code>.env.local</code> e inserisci i valori della tua app web Firebase.
        </p>
      </div>
    );
  if (auth.status === 'loading')
    return (
      <div className="center-page">
        <Logo size={48} />
        <div className="spinner" />
      </div>
    );
  if (auth.status === 'signedOut') return <LoginPage />;
  if (auth.status === 'denied') return <DeniedPage user={auth.user} />;

  return (
    <SettingsProvider>
      <div className="shell">
        <header className="topbar">
          <NavLink to="/" className="brand">
            <Logo size={26} />
            <span>Apex</span>
          </NavLink>
          <nav>
            <NavLink to="/" end>
              Uscite
            </NavLink>
            <NavLink to="/segmenti">Segmenti</NavLink>
            <NavLink to="/analisi">Analisi</NavLink>
            <NavLink to="/importa">Importa</NavLink>
            <NavLink to="/impostazioni">Impostazioni</NavLink>
          </nav>
        </header>
        <main className="content">
          <Suspense fallback={<div className="spinner" />}>
          <Routes>
            <Route path="/" element={<ActivitiesPage />} />
            <Route path="/uscita/:id" element={<ActivityPage />} />
            <Route path="/uscita/:id/nuovo-segmento" element={<SegmentEditorPage />} />
            <Route path="/segmenti" element={<SegmentsPage />} />
            <Route path="/segmento/:id" element={<SegmentPage />} />
            <Route path="/analisi" element={<AnalysisPage />} />
            <Route path="/importa" element={<ImportPage />} />
            <Route path="/impostazioni" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
        </main>
        <GarminAutoSync />
        <MaintenanceWatcher />
      </div>
    </SettingsProvider>
  );
}
