import React, { Suspense, lazy } from 'react';
import { Navigate } from 'react-router-dom';
import { compositionEnabled } from './features';
import { App, PatchListPage, AuthorPage, PatchDetailsPage, CreateAndEditPatchPage, PatchNotFoundPage, DevicePage, RackPage, CompositionPage, LoginPage, CollectionsPage, CollectionPage, EditCollectionPage } from 'containers';

// The editor and its host adapter are a separate chunk, loaded on the editor URL only.
const PdEditorPage = lazy(() => import('./pdEditor/PdEditorPage'));

// react-router 6 route objects, equivalent to the old JSX <Route> tree. The optional
// params that react-router 2 wrote as `patches(/:topFilter)(/:subFilter)` and
// `patch(/:patchSeoName)` are the `:param?` optional segments here, so every URL the app
// linked to still matches: /patches, /patches/latest, /patches/authors/<name>, /patch,
// /patch/<seoName>, etc. App is the layout (it renders <Outlet/>); the index route
// redirects / to patches/latest, as IndexRedirect did.
export const routesFor = ({ composition }) => [
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <Navigate to="patches/latest" replace /> },
      { path: 'patches/authors/:authorName', element: <AuthorPage /> },
      { path: 'patches/:topFilter?/:subFilter?', element: <PatchListPage /> },
      { path: 'patch/:patchSeoName?', element: <PatchDetailsPage /> },
      {
        path: 'patch/:patchSeoName/editor',
        element: <Suspense fallback={<div className="wrapper"><p>Loading the editor…</p></div>}><PdEditorPage /></Suspense>,
      },
      { path: 'patch-not-found', element: <PatchNotFoundPage /> },
      { path: 'create-patch', element: <CreateAndEditPatchPage /> },
      { path: 'edit-patch/:patchSeoName?', element: <CreateAndEditPatchPage /> },
      { path: 'device', element: <DevicePage /> },
      { path: 'rack', element: <RackPage /> },
      ...(composition ? [{ path: 'compose/:id?', element: <CompositionPage /> }] : []),
      { path: 'collections', element: <CollectionsPage /> },
      { path: 'collections/new', element: <EditCollectionPage /> },
      { path: 'collections/:slug', element: <CollectionPage /> },
      { path: 'collections/:slug/edit', element: <EditCollectionPage /> },
      { path: 'login', element: <LoginPage /> },
    ],
  },
];

export default routesFor({ composition: compositionEnabled });
