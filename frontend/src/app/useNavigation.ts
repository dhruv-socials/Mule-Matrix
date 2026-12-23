import { useCallback, useEffect, useRef, useState } from 'react';
import { applyNav, parseNav, serializeNav, type NavOptions, type NavState, type NavTarget } from './routes';

/**
 * Navigation state mirrored in the URL query. View and case changes push a history entry; run and
 * leaf changes (or opts.replace) replace it. Back and Forward restore the state.
 */
export function useNavigation() {
  const [nav, setNav] = useState<NavState>(() => parseNav(window.location.search));
  const navRef = useRef(nav);
  navRef.current = nav;

  // Normalise the URL on first load (adds view=cases when missing)
  useEffect(() => {
    const url = serializeNav(navRef.current);
    if (url !== window.location.search) window.history.replaceState(null, '', url + window.location.hash);
  }, []);

  useEffect(() => {
    const onPop = () => setNav(parseNav(window.location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: NavTarget, opts: NavOptions = {}) => {
    const current = navRef.current;
    const next = applyNav(current, to);
    const url = serializeNav(next);
    if (url === serializeNav(current)) return;
    const push = !opts.replace && (next.view !== current.view || next.caseId !== current.caseId);
    if (push) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
    navRef.current = next;
    setNav(next);
  }, []);

  return { nav, navigate };
}
