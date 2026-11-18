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

// The SPA still asks WordPress who the current user is (PH2 replaces this). There is no WordPress
// here, and the proxy never carries credentials, so answer as "not logged in".
export const wordpressStub = () => (req, res, next) => {
  const url = req.url || '';
  if (url.startsWith('/wp-admin/admin-ajax.php') && url.includes('action=owl-get-current-user-info')) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: 200, result: {} }));
    return;
  }
  next();
};
