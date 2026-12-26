import { useState } from 'react';
import { Link, Route, Routes } from 'react-router';
import { LoadError } from './components/Parts';
import { Shell } from './components/Shell';
import { useAppearance, useStatus, useWorld } from './lib/hooks';
import { isRemote } from './lib/store';
import { useVeilDrops } from './lib/veil';
import { BrowsePage } from './pages/Browse';
import { CheckPage } from './pages/Check';
import { HomePage } from './pages/Home';
import { SearchPage } from './pages/Search';
import { SettingsPage } from './pages/Settings';
import { Setup, SignIn } from './pages/Start';
import { TitlePage } from './pages/Title';
import { WatchPage } from './pages/Watch';

function NotFound() {
  useWorld('home');
  return (
    <div className="grid justify-items-start gap-4 px-(--edge) pt-16">
      <title>Not found · Trio</title>
      <h1 className="title-page m-0">There is no page here</h1>
      <Link to="/" className="btn-solid">
        Go home
      </Link>
    </div>
  );
}

function Library() {
  useVeilDrops();
  return (
    <Routes>
      <Route path="/watch/:file" element={<WatchPage />} />
      <Route element={<Shell />}>
        <Route index element={<HomePage />} />
        <Route path="/movies" element={<BrowsePage key="movie" kind="movie" />} />
        <Route path="/tv" element={<BrowsePage key="tv" kind="tv" />} />
        <Route path="/anime" element={<BrowsePage key="anime" kind="anime" />} />
        <Route path="/title/:id" element={<TitlePage />} />
        <Route path="/search" element={<SearchPage />} />
        {!isRemote() && <Route path="/check" element={<CheckPage />} />}
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

/** On the PC: the first start asks for the folders before there is anything to show. */
function OnPc() {
  const { data, error, refetch } = useStatus();
  // Adding the first folder ends `setup`, but the user is still busy there.
  const [setup, setSetup] = useState<boolean | null>(null);
  if (data && setup === null) setSetup(data.setup);
  if (!data) return error ? <LoadError error={error} retry={() => void refetch()} /> : null;
  return setup ? <Setup onDone={() => setSetup(false)} /> : <Library />;
}

export function App() {
  useAppearance();
  return isRemote() ? (
    <SignIn>
      <Library />
    </SignIn>
  ) : (
    <OnPc />
  );
}
