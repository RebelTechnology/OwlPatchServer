import React, { useContext, useEffect } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom';

export const LEAVE_MESSAGE = 'You have unsaved changes in the editor. Leave this page and lose them?';

function Blocker({ when }) {
  // A hash change on the same page (the patch page's tabs) keeps the editor mounted: no prompt.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(LEAVE_MESSAGE)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  return null;
}

// With `when` true, every in-app navigation (links, the nav bar, back/forward, redirects through
// customHistory) asks before leaving; unloading the page is the panel's beforeunload handler.
// useBlocker needs the data router (index.js's createBrowserRouter); without one (a plain
// MemoryRouter in a unit test) the guard does nothing.
export default function NavigationGuard({ when }) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return dataRouter && when ? <Blocker when={when} /> : null;
}
