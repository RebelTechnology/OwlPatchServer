// A small HOC that gives class components the router data react-router 2 used to inject as
// props and context. react-router 6 exposes this only through hooks (useLocation, useParams,
// useNavigate), which a class component cannot call directly, so this wraps the component in a
// function component that reads the hooks and passes them down.
//
// It reproduces exactly the shape the existing components rely on:
//   - props.location     the current location ({ pathname, hash, search, ... })
//   - props.routeParams  the matched route params (react-router 2's name for useParams())
//   - props.router       { push(path), replace(path) } for the old this.context.router.push /
//                         this.props.router.push call sites
// Behaviour (URLs and redirects) is unchanged; only the plumbing differs.
import React from 'react';
import { useLocation, useParams, useNavigate } from 'react-router-dom';

function splitHash(path) {
  const hashAt = path.indexOf('#');
  if (hashAt === -1) return path;
  return { pathname: path.slice(0, hashAt), hash: path.slice(hashAt) };
}

export default function withRouter(Component) {
  function WithRouter(props) {
    const routerLocation = useLocation();
    const routeParams = useParams();
    const navigate = useNavigate();
    // react-router 2 put the parsed query string on location.query; v6 only has location.search.
    // Rebuild a query object so components that read location.query (e.g. LoginPage's returnTo)
    // keep working unchanged.
    const query = {};
    for (const [k, v] of new URLSearchParams(routerLocation.search)) query[k] = v;
    const location = { ...routerLocation, query };
    const router = {
      push: (path) => navigate(splitHash(path)),
      replace: (path) => navigate(splitHash(path), { replace: true }),
    };
    return (
      <Component
        {...props}
        location={location}
        routeParams={routeParams}
        router={router}
      />
    );
  }
  WithRouter.displayName = `withRouter(${Component.displayName || Component.name || 'Component'})`;
  return WithRouter;
}
