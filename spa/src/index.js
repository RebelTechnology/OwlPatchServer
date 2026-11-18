import React from 'react';
import { createRoot } from 'react-dom/client';
import { thunk } from 'redux-thunk';
import { createStore, applyMiddleware } from 'redux';
import { composeWithDevTools } from '@redux-devtools/extension';
import { Provider } from 'react-redux';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';

import { setRouter } from './customHistory';
import routes from './routes';
import reducers from './reducers';

const store = createStore(reducers, composeWithDevTools(
  applyMiddleware(thunk),
));

// A data router, so the thunk actions can navigate outside React (see customHistory.js).
const router = createBrowserRouter(routes);
setRouter(router);

createRoot(document.getElementById('owl-spa')).render(
  <Provider store={store}>
    <RouterProvider router={router} />
  </Provider>
);

export const dispatch = store.dispatch; // to allow non react lib files like owlCmd to be able to dispatch actions.
