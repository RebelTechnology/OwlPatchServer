// Middleware for the Vite dev and preview servers.

const READ_ONLY_METHODS = ['GET', 'HEAD'];

// /api is proxied to the live site's API. The proxy is read only: anything but GET and HEAD
// is refused here with 405 and never reaches the proxy.
export const apiGuard = () => (req, res, next) => {
  const url = req.url || '';
  if (url === '/api' || url.startsWith('/api/') || url.startsWith('/api?')) {
    if (!READ_ONLY_METHODS.includes((req.method || '').toUpperCase())) {
      res.statusCode = 405;
      res.setHeader('Allow', READ_ONLY_METHODS.join(', '));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'The dev proxy to the live API is read only (GET and HEAD)' }));
      return;
    }
  }
  next();
};

// The SPA asks the API who the current user is (GET /api/me) and can end a session
// (POST /api/logout). In dev and in the smoke there is no OIDC provider and the proxy carries no
// credentials, so /api/me would be anonymous anyway and the fixture mock does not serve it: answer
// both locally. /api/me is "not logged in"; /api/logout is 204, like the real endpoint.
export const apiAuthStub = () => (req, res, next) => {
  const url = req.url || '';
  const method = (req.method || '').toUpperCase();
  if (url === '/api/me' || url.startsWith('/api/me?')) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ loggedIn: false }));
    return;
  }
  if ((url === '/api/logout' || url.startsWith('/api/logout?')) && method === 'POST') {
    res.statusCode = 204;
    res.end();
    return;
  }
  next();
};
