import React from 'react';
import { Navigate } from 'react-router-dom';
import { App, PatchListPage, AuthorPage, PatchDetailsPage, CreateAndEditPatchPage, PatchNotFoundPage, DevicePage, LoginPage, CollectionsPage, CollectionPage, EditCollectionPage } from 'containers';

// react-router 6 route objects, equivalent to the old JSX <Route> tree. The optional
// params that react-router 2 wrote as `patches(/:topFilter)(/:subFilter)` and
// `patch(/:patchSeoName)` are the `:param?` optional segments here, so every URL the app
// linked to still matches: /patches, /patches/latest, /patches/authors/<name>, /patch,
// /patch/<seoName>, etc. App is the layout (it renders <Outlet/>); the index route
// redirects / to patches/latest, as IndexRedirect did.
export default [
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, element: <Navigate to="patches/latest" replace /> },
      { path: 'patches/authors/:authorName', element: <AuthorPage /> },
      { path: 'patches/:topFilter?/:subFilter?', element: <PatchListPage /> },
      { path: 'patch/:patchSeoName?', element: <PatchDetailsPage /> },
      { path: 'patch-not-found', element: <PatchNotFoundPage /> },
      { path: 'create-patch', element: <CreateAndEditPatchPage /> },
      { path: 'edit-patch/:patchSeoName?', element: <CreateAndEditPatchPage /> },
      { path: 'device', element: <DevicePage /> },
      { path: 'collections', element: <CollectionsPage /> },
      { path: 'collections/new', element: <EditCollectionPage /> },
      { path: 'collections/:slug', element: <CollectionPage /> },
      { path: 'collections/:slug/edit', element: <EditCollectionPage /> },
      { path: 'login', element: <LoginPage /> },
    ],
  },
];
